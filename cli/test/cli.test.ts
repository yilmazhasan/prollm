import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { run } from '../src/cli.js';
import { delta, fakeApi, fakeStream, hideKeys, type FakeApi } from './helpers.js';

let dir: string;
let api: FakeApi | undefined;
let out: string;
let err: string;
let restore: () => void;
const noStdin = async () => '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'prollm-test-'));
  process.env.PROLLM_CONFIG_DIR = dir;
  restore = hideKeys(join(dir, 'claude'));
  out = '';
  err = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    out += String(chunk);
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    err += String(chunk);
    return true;
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  restore();
  process.exitCode = undefined;
  rmSync(dir, { recursive: true, force: true });
  await api?.close();
  api = undefined;
});

async function setup(reply: string | Record<string, unknown>): Promise<FakeApi> {
  api = await fakeApi(reply);
  await run(['profile', 'new', 'test', '--api-key', 'sk-1', '--base-url', api.url, '--no-copy'], noStdin);
  out = '';
  return api;
}

test('unquoted words become one prompt and the answer is printed', async () => {
  const { requests } = await setup('Paris');
  await run(['What', 'is', 'the', 'capital', 'of', 'France?'], noStdin);
  expect(requests[0]!.body.messages).toEqual([{ role: 'user', content: 'What is the capital of France?' }]);
  expect(out).toBe('Paris\n');
});

test('a JSON answer is printed formatted', async () => {
  await setup('{"capital":"Paris"}');
  await run(['capital of France as JSON'], noStdin);
  expect(out).toBe('{\n  "capital": "Paris"\n}\n');
});

test('piped input is appended, and options after the first word are prompt text', async () => {
  const { requests } = await setup('ok');
  await run(['-m', 'other-model', 'explain', '-m', 'here'], async () => 'some file\n');
  expect(requests[0]!.body.model).toBe('other-model');
  expect(requests[0]!.body.messages).toEqual([{ role: 'user', content: 'explain -m here\n\nsome file' }]);
});

test('`--` makes command names and options part of the prompt', async () => {
  const { requests } = await setup('ok');
  await run(['--', 'profile', '--help', 'means', 'what?'], noStdin);
  expect(requests[0]!.body.messages).toEqual([{ role: 'user', content: 'profile --help means what?' }]);
});

test('profiles can be listed, configured and switched', async () => {
  await setup('ok');
  await run(['profile', 'n', 'second', '--model', 'm2'], noStdin);
  await run(['profile', 'configure', 'second', '--system-prompt', 'Be brief.'], noStdin);
  await run(['profile', 'set', '--default', 'second'], noStdin);
  out = '';
  await run(['profile', 'ls'], noStdin);
  expect(out).toMatch(/^ {2}test .*\n\* second +m2 /);
  out = '';
  await run(['profile'], noStdin);
  expect(out).toMatch(/^second \(default\)\n/);
  expect(out).toMatch(/SYSTEM_PROMPT +Be brief\./);
  expect(out).not.toContain('sk-1');
});

test('--json prints the reply as pretty JSON', async () => {
  const { requests } = await setup('```json\n{"cities":["Paris"]}\n```');
  await run(['--json', 'cities'], noStdin);
  expect(out).toBe('{\n  "cities": [\n    "Paris"\n  ]\n}\n');
  expect(requests[0]!.body.response_format).toEqual({ type: 'json_object' });
  expect(process.exitCode).toBeUndefined();
});

test('--json fails when the reply is not JSON', async () => {
  await setup('Sure! Here it is.');
  await run(['-j', 'cities'], noStdin);
  expect(out).toBe('Sure! Here it is.\n');
  expect(err).toMatch(/not valid JSON/);
  expect(process.exitCode).toBe(1);
});

test('--tools sends the functions and prints the calls as JSON', async () => {
  const tools = join(dir, 'tools.json');
  writeFileSync(tools, JSON.stringify([{ name: 'weather', parameters: { type: 'object' } }]));
  const { requests } = await setup({
    content: 'Checking.',
    tool_calls: [{ id: 'c1', function: { name: 'weather', arguments: '{"city":"Paris"}' } }],
  });
  await run(['--tools', tools, '--tool-choice', 'weather', 'weather', 'in', 'Paris'], noStdin);
  expect(JSON.parse(out)).toEqual([{ id: 'c1', name: 'weather', arguments: { city: 'Paris' } }]);
  expect(err).toContain('Checking.');
  expect(requests[0]!.body.tool_choice).toEqual({ type: 'function', function: { name: 'weather' } });
});

test('a bad tools file fails before any request', async () => {
  const { requests } = await setup('ok');
  await expect(run(['--tools', join(dir, 'nope.json'), 'hi'], noStdin)).rejects.toThrow(/no such file/);
  await expect(run(['--tool-choice', 'auto', 'hi'], noStdin)).rejects.toThrow(/needs --tools/);
  expect(requests).toHaveLength(0);
});

test('init saves a provider profile without copying a found key', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-ant-env';
  await run(['init', '--provider', 'anthropic'], noStdin);
  expect(out).toMatch(/Saved profile "anthropic" as the default/);
  const saved = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
  expect(saved.default).toBe('anthropic');
  expect(saved.profiles.anthropic).toMatchObject({ apiKey: '', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-opus-5-5' });
  await expect(run(['init', '--provider', 'anthropic'], noStdin)).rejects.toThrow(/already exists/);
  await expect(run(['init', '--provider', 'custom', '--base-url', 'http://localhost:1234/v1'], noStdin)).rejects.toThrow(
    /needs --model/,
  );
  await expect(run(['init', '--provider', 'nope'], noStdin)).rejects.toThrow(/unknown provider/);
});

test('without any profile, a key in the environment is enough', async () => {
  await expect(run(['hi'], noStdin)).rejects.toThrow(/prollm init/);
  process.env.PROLLM_API_KEY = 'sk-env';
  const calls: { url: string; auth: string | null }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, auth: new Headers(init.headers).get('authorization') });
    return new Response(JSON.stringify({ choices: [{ message: { content: 'hello' } }] }));
  });
  try {
    await run(['hi'], noStdin);
  } finally {
    vi.unstubAllGlobals();
  }
  expect(calls).toEqual([{ url: 'https://api.openai.com/v1/chat/completions', auth: 'Bearer sk-env' }]);
  expect(out).toBe('hello\n');
});

test('--stream prints text as it comes, and still formats JSON', async () => {
  for (const [chunks, expected] of [
    [['Hel', 'lo'], 'Hello\n'],
    [['{"a"', ':1}'], '{\n  "a": 1\n}\n'],
  ] as const) {
    const { requests, url } = (api = await fakeStream([...chunks.map(delta), 'data: [DONE]\n\n']));
    await run(['init', '--provider', 'custom', '--base-url', url, '--model', 'm', '--force'], noStdin);
    out = '';
    await run(['--stream', '--no-copy', 'hi'], noStdin);
    expect(out).toBe(expected);
    expect(requests[0]!.body.stream).toBe(true);
    await api.close();
  }
  api = undefined;
  await expect(run(['--stream', '--json', 'hi'], noStdin)).rejects.toThrow(/cannot be combined/);
});

test('piped output is not streamed by default', async () => {
  const { requests } = await setup('ok');
  await run(['hi'], noStdin);
  expect(requests[0]!.body.stream).toBeUndefined();
});

test('--temperature and --raw apply to one prompt', async () => {
  const { requests } = await setup('{"a":1}');
  await run(['--temperature', '0.3', '--raw', 'hi'], noStdin);
  expect(requests[0]!.body.temperature).toBe(0.3);
  expect(out).toBe('{"a":1}\n');
  await expect(run(['--temperature', '9', 'hi'], noStdin)).rejects.toThrow(/at most 2/);
});

test('an askoai config file works as is', async () => {
  api = await fakeApi('ok');
  const profiles = { work: { apiKey: 'sk-1', baseUrl: api.url, model: 'm', maxTokens: 9, copy: false, stream: true } };
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ default: 'work', profiles }));
  await run(['hi'], noStdin);
  expect(api.requests[0]!.body).toMatchObject({ model: 'm', max_completion_tokens: 9 });
  expect(out).toBe('ok\n');
});
