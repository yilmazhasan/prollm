import type { JsonSchemaFormat, Tool, ToolChoice } from './inputs.js';
import { isLoopback, missingKeyHint, resolveApiKey } from './providers.js';
import { DEFAULT_TIMEOUT, type Profile } from './settings.js';

interface ChatResponse {
  choices?: {
    message?: {
      content?: string | { type?: string; text?: string }[] | null;
      refusal?: string | null;
      tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[];
    };
  }[];
  error?: { message?: string } | string;
}

export interface ChatOptions {
  /** Defaults to whatever `resolveApiKey` finds. */
  apiKey?: string;
  tools?: Tool[];
  toolChoice?: ToolChoice;
  /** Ask for a JSON reply; a schema also describes its shape. */
  json?: boolean;
  schema?: JsonSchemaFormat;
  fetch?: typeof fetch;
}

export interface ToolCall {
  id: string;
  name: string;
  /** Parsed JSON arguments, or the raw text if the model sent invalid JSON. */
  arguments: unknown;
}

export interface Reply {
  content: string;
  toolCalls: ToolCall[];
}

/**
 * Not every server honors `response_format` (Anthropic's ignores it, and
 * OpenAI's JSON mode wants "JSON" mentioned in the messages), so JSON is
 * also asked for in the system prompt.
 */
function jsonInstruction(schema?: JsonSchemaFormat): string {
  const base = 'Reply with a single valid JSON value only: no prose, no Markdown code fences.';
  return schema ? `${base} It must conform to this JSON Schema:\n${JSON.stringify(schema.schema)}` : base;
}

function parseArguments(raw: string | undefined): unknown {
  if (!raw?.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** Sends one prompt to the Chat Completions endpoint and returns the reply. */
export default async function chatai(profile: Profile, prompt: string, options: ChatOptions = {}): Promise<Reply> {
  const url = `${profile.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const apiKey = options.apiKey ?? resolveApiKey(profile)?.key;
  if (!apiKey && !isLoopback(url)) throw new Error(missingKeyHint(profile));

  const json = options.json || options.schema !== undefined;
  const system = [profile.systemPrompt, json ? jsonInstruction(options.schema) : ''].filter(Boolean).join('\n\n');
  const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }];
  const body = {
    model: profile.model,
    messages,
    temperature: profile.temperature,
    top_p: profile.topP,
    max_completion_tokens: profile.maxTokens,
    tools: options.tools,
    tool_choice: options.toolChoice,
    response_format: options.schema
      ? { type: 'json_schema', json_schema: options.schema }
      : json
        ? { type: 'json_object' }
        : undefined,
  };

  const timeout = profile.timeout ?? DEFAULT_TIMEOUT;
  let res: Response;
  let text: string;
  try {
    res = await (options.fetch ?? fetch)(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(apiKey && { authorization: `Bearer ${apiKey}` }) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout * 1000),
    });
    text = await res.text();
  } catch (err) {
    if ((err as Error).name === 'TimeoutError') {
      throw new Error(`no response from ${url} within ${timeout}s (change it with \`prollm profile configure --timeout <seconds>\`)`, {
        cause: err,
      });
    }
    const cause = (err as Error).cause as Error | undefined;
    throw new Error(`could not reach ${url}: ${cause?.message || (err as Error).message}`, { cause: err });
  }

  let data: ChatResponse | undefined;
  try {
    data = JSON.parse(text) as ChatResponse;
  } catch {
    // non-JSON body, handled below
  }
  if (!res.ok) {
    const error = data?.error;
    const detail = (typeof error === 'string' ? error : error?.message) || text.trim().slice(0, 300) || res.statusText;
    throw new Error(`API error ${res.status}: ${detail}`);
  }

  const message = data?.choices?.[0]?.message;
  const content = Array.isArray(message?.content)
    ? message.content.map((part) => part?.text ?? '').join('')
    : (message?.content ?? '');
  const toolCalls = (message?.tool_calls ?? [])
    .filter((call) => call?.function?.name)
    .map((call) => ({ id: call.id ?? '', name: call.function!.name!, arguments: parseArguments(call.function!.arguments) }));
  if (content || toolCalls.length > 0) return { content, toolCalls };
  if (message?.refusal) throw new Error(`the model refused: ${message.refusal}`);
  throw new Error(`unexpected response from ${url}: no message content`);
}
