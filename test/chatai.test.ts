import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import chatai from '../src/chatai.js';
import { parseTools } from '../src/inputs.js';
import { newProfile } from '../src/settings.js';
import { fakeApi, hideKeys, type FakeApi } from './helpers.js';

let api: FakeApi | undefined;
let dir: string;
let restore: () => void;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'prollm-test-'));
  restore = hideKeys(dir);
});
afterEach(async () => {
  restore();
  rmSync(dir, { recursive: true, force: true });
  await api?.close();
  api = undefined;
});

test('sends the prompt, system prompt and only the settings that are set', async () => {
  api = await fakeApi('Paris');
  const profile = { ...newProfile(), apiKey: 'sk-1', baseUrl: api.url, systemPrompt: 'Be brief.', maxTokens: 50 };
  expect(await chatai(profile, 'Capital of France?')).toEqual({ content: 'Paris', toolCalls: [] });
  expect(api.requests[0]!.headers.authorization).toBe('Bearer sk-1');
  expect(api.requests[0]!.body).toEqual({
    model: profile.model,
    messages: [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Capital of France?' },
    ],
    max_completion_tokens: 50,
  });
});

test('API errors carry the status and the message', async () => {
  api = await fakeApi('Incorrect API key provided', 401);
  const profile = { ...newProfile(), apiKey: 'sk-bad', baseUrl: api.url };
  await expect(chatai(profile, 'hi')).rejects.toThrow('API error 401: Incorrect API key provided');
});

test('a missing API key fails before any request, except for local servers', async () => {
  await expect(chatai(newProfile(), 'hi')).rejects.toThrow(/no API key for api\.openai\.com/);
  api = await fakeApi('hello');
  await chatai({ ...newProfile(), baseUrl: api.url }, 'hi');
  expect(api.requests[0]!.headers.authorization).toBeUndefined();
});

test('JSON mode asks in both the system prompt and response_format', async () => {
  api = await fakeApi('{"a":1}');
  const profile = { ...newProfile(), apiKey: 'sk-1', baseUrl: api.url, systemPrompt: 'Be brief.' };
  const schema = { name: 'answer', schema: { type: 'object', properties: { a: { type: 'number' } } } };
  await chatai(profile, 'hi', { schema });
  const body = api.requests[0]!.body as { messages: { content: string }[]; response_format: unknown };
  expect(body.response_format).toEqual({ type: 'json_schema', json_schema: schema });
  expect(body.messages[0]!.content).toMatch(/^Be brief\.\n\nReply with a single valid JSON value only.*\n\{"type":"object"/s);
});

test('tools are sent and tool calls come back parsed', async () => {
  api = await fakeApi({
    content: null,
    tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'weather', arguments: '{"city":"Paris"}' } }],
  });
  const tools = parseTools([{ name: 'weather', parameters: { type: 'object' } }], 'tools.json');
  const profile = { ...newProfile(), apiKey: 'sk-1', baseUrl: api.url };
  const reply = await chatai(profile, 'Weather in Paris?', { tools, toolChoice: 'auto' });
  expect(reply).toEqual({ content: '', toolCalls: [{ id: 'call_1', name: 'weather', arguments: { city: 'Paris' } }] });
  expect(api.requests[0]!.body.tools).toEqual(tools);
  expect(api.requests[0]!.body.tool_choice).toBe('auto');
});
