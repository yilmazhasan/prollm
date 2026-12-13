import { readFileSync } from 'node:fs';

export interface Tool {
  type: 'function';
  function: { name: string; description?: string; parameters: Record<string, unknown>; strict?: boolean };
}

export type ToolChoice = 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };

export interface JsonSchemaFormat {
  name: string;
  schema: Record<string, unknown>;
  strict?: boolean;
}

// What OpenAI accepts for tool and schema names.
const NAME = /^[A-Za-z0-9_-]{1,64}$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function readJsonFile(path: string, what: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    const { code, message } = err as NodeJS.ErrnoException;
    throw new Error(`cannot read ${what} file ${path}: ${code === 'ENOENT' ? 'no such file' : message}`, { cause: err });
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${what} file ${path} is not valid JSON: ${(err as Error).message}`, { cause: err });
  }
}

/**
 * Accepts a tool or a list of them (bare or as `{ "tools": [...] }`) in OpenAI's
 * format, as bare function definitions, or in Anthropic's (`input_schema`).
 */
export function parseTools(data: unknown, source: string): Tool[] {
  const list = Array.isArray(data) ? data : isObject(data) ? (Array.isArray(data.tools) ? data.tools : [data]) : [];
  if (list.length === 0) throw new Error(`${source}: expected a tool or a list of tools`);
  const seen = new Set<string>();
  return list.map((entry: unknown, i): Tool => {
    const where = `${source}: tool #${i + 1}`;
    if (!isObject(entry)) throw new Error(`${where} is not an object`);
    if (entry.type !== undefined && entry.type !== 'function' && entry.type !== 'custom') {
      throw new Error(`${where}: only function tools are supported, not "${String(entry.type)}"`);
    }
    const fn = isObject(entry.function) ? entry.function : entry;
    const { name, description, strict } = fn;
    if (typeof name !== 'string' || !NAME.test(name)) {
      throw new Error(`${where}: "name" must be 1-64 letters, digits, "_" or "-"`);
    }
    if (seen.has(name)) throw new Error(`${where}: duplicate tool name "${name}"`);
    seen.add(name);
    if (description !== undefined && typeof description !== 'string') {
      throw new Error(`${where} (${name}): "description" must be a string`);
    }
    const parameters = fn.parameters ?? fn.input_schema ?? { type: 'object', properties: {} };
    if (!isObject(parameters)) throw new Error(`${where} (${name}): "parameters" must be a JSON Schema object`);
    return {
      type: 'function',
      function: {
        name,
        ...(description && { description }),
        parameters,
        ...(typeof strict === 'boolean' && { strict }),
      },
    };
  });
}

export function loadTools(path: string): Tool[] {
  return parseTools(readJsonFile(path, 'tools'), path);
}

export function parseToolChoice(choice: string, tools: Tool[]): ToolChoice {
  if (choice === 'auto' || choice === 'none' || choice === 'required') return choice;
  if (tools.some((t) => t.function.name === choice)) return { type: 'function', function: { name: choice } };
  const names = tools.map((t) => t.function.name).join(', ');
  throw new Error(`--tool-choice must be auto, none, required or a tool name (have: ${names})`);
}

/** Accepts a JSON Schema, or OpenAI's `{ "name", "schema", "strict" }` wrapper around one. */
export function loadSchema(path: string): JsonSchemaFormat {
  const data = readJsonFile(path, 'schema');
  if (!isObject(data)) throw new Error(`${path}: a JSON Schema must be an object`);
  if (!isObject(data.schema)) return { name: 'response', schema: data };
  const name = data.name ?? 'response';
  if (typeof name !== 'string' || !NAME.test(name)) throw new Error(`${path}: "name" must be 1-64 letters, digits, "_" or "-"`);
  return { name, schema: data.schema, ...(typeof data.strict === 'boolean' && { strict: data.strict }) };
}
