import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { loadSchema, loadTools, parseToolChoice, parseTools } from '../src/inputs.js';

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'prollm-test-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const file = (name: string, data: unknown) => {
  const path = join(dir, name);
  writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
  return path;
};

const weather = {
  type: 'function',
  function: { name: 'weather', description: 'Current weather', parameters: { type: 'object', properties: { city: { type: 'string' } } } },
};

test('OpenAI, bare and Anthropic tool formats all load the same', () => {
  const { parameters, ...rest } = weather.function;
  expect(loadTools(file('a.json', [weather]))).toEqual([weather]);
  expect(loadTools(file('b.json', { tools: [{ ...rest, parameters }] }))).toEqual([weather]);
  expect(loadTools(file('c.json', { ...rest, input_schema: parameters }))).toEqual([weather]);
});

test('a tool without parameters takes none', () => {
  expect(parseTools([{ name: 'now' }], 'x')[0]!.function.parameters).toEqual({ type: 'object', properties: {} });
});

test('bad tool files are explained', () => {
  expect(() => loadTools(join(dir, 'missing.json'))).toThrow(/no such file/);
  expect(() => loadTools(file('bad.json', '{oops'))).toThrow(/not valid JSON/);
  expect(() => parseTools([], 'x')).toThrow(/expected a tool/);
  expect(() => parseTools([{ name: 'has space' }], 'x')).toThrow(/tool #1: "name"/);
  expect(() => parseTools([{ name: 'a' }, { name: 'a' }], 'x')).toThrow(/duplicate/);
  expect(() => parseTools([{ type: 'web_search', name: 'a' }], 'x')).toThrow(/only function tools/);
  expect(() => parseTools([{ name: 'a', parameters: 'x' }], 'x')).toThrow(/JSON Schema object/);
});

test('tool choice', () => {
  const tools = parseTools([weather], 'x');
  expect(parseToolChoice('required', tools)).toBe('required');
  expect(parseToolChoice('weather', tools)).toEqual({ type: 'function', function: { name: 'weather' } });
  expect(() => parseToolChoice('nope', tools)).toThrow(/have: weather/);
});

test('a schema file is a bare JSON Schema or the OpenAI wrapper', () => {
  const schema = { type: 'object', properties: { a: { type: 'number' } } };
  expect(loadSchema(file('s.json', schema))).toEqual({ name: 'response', schema });
  expect(loadSchema(file('w.json', { name: 'answer', strict: true, schema }))).toEqual({ name: 'answer', strict: true, schema });
  expect(() => loadSchema(file('n.json', [1]))).toThrow(/must be an object/);
});
