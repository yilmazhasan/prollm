import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { run } from '../src/cli.js';
import { fakeApi, type FakeApi } from './helpers.js';

let dir: string;
let api: FakeApi | undefined;
let out: string;
const noStdin = async () => '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'prollm-test-'));
  process.env.PROLLM_CONFIG_DIR = dir;
  out = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    out += String(chunk);
    return true;
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
  await api?.close();
  api = undefined;
});

async function setup(reply: string): Promise<FakeApi> {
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
