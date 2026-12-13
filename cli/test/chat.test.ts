import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { parseCommand } from '../src/chat.js';
import { run } from '../src/cli.js';
import { loadConversation, recentMessages } from '../src/conversation.js';
import { delta, hideKeys } from './helpers.js';

interface Body {
  model: string;
  stream?: boolean;
  messages: { role: string; content: string }[];
}

let dir: string;
let out: string;
let err: string;
let restore: () => void;
let close: (() => void) | undefined;
let requests: Body[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'prollm-test-'));
  process.env.PROLLM_CONFIG_DIR = dir;
  restore = hideKeys(join(dir, 'claude'));
  out = '';
  err = '';
  requests = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => ((out += String(chunk)), true));
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => ((err += String(chunk)), true));
});
afterEach(() => {
  vi.restoreAllMocks();
  restore();
  close?.();
  rmSync(dir, { recursive: true, force: true });
});

/** A server whose answer to the nth request is `answer(n)`: pieces of text, `null` to fail, or 'hang' at the end to never finish. */
async function serve(answer: (n: number) => string[] | null): Promise<void> {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const body = JSON.parse(raw) as Body;
      const pieces = answer(requests.push(body));
      if (!pieces) {
        res.writeHead(500, { 'content-type': 'application/json' }).end('{"error":{"message":"broken"}}');
      } else if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: pieces.join('') } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }));
      } else {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const piece of pieces) if (piece !== 'hang') res.write(delta(piece));
        if (!pieces.includes('hang')) res.end(`data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\ndata: [DONE]\n\n`);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  close = () => {
    server.closeAllConnections();
    server.close();
  };
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  await run(['init', '--provider', 'custom', '--base-url', url, '--model', 'm1'], async () => '');
  out = '';
}

async function chat(args: string[], lines: string[], stdin = ''): Promise<void> {
  const queue = [...lines];
  await run([...args], async () => stdin, async () => queue.shift());
}

const saved = () => readdirSync(join(dir, 'conversations')).map((name) => loadConversation(name.replace('.json', '')));

test('each message is sent with the history, and the chat is saved privately', async () => {
  await serve((n) => ['answer ', String(n)]);
  await chat(['chat'], ['one', '', 'two', '/usage']);
  expect(out).toBe('answer 1\nanswer 2\n');
  expect(requests[1]!.messages).toEqual([
    { role: 'user', content: 'one' },
    { role: 'assistant', content: 'answer 1' },
    { role: 'user', content: 'two' },
  ]);
  expect(err).toContain('20 tokens in, 10 tokens out');
  const [conversation] = saved();
  expect(conversation!.messages).toHaveLength(4);
  expect(err).toContain(`prollm chat --resume ${conversation!.id}`);
  if (process.platform !== 'win32') {
    expect(statSync(join(dir, 'conversations')).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, 'conversations', `${conversation!.id}.json`)).mode & 0o777).toBe(0o600);
  }
  expect(readFileSync(join(dir, 'conversations', `${conversation!.id}.json`), 'utf8')).not.toContain('apiKey');
});

test('a saved chat can be resumed, listed and deleted', async () => {
  await serve((n) => [`answer ${n}`]);
  await chat(['chat', '-m', 'm2', 'first', 'question'], []);
  const { id } = saved()[0]!;
  out = '';
  await chat(['chat', '--resume'], ['next']);
  expect(out).toBe('answer 1\nanswer 2\n');
  expect(requests[1]!.model).toBe('m2');
  expect(requests[1]!.messages).toHaveLength(3);
  await chat(['chat', '--resume', id], []);
  expect(saved()).toHaveLength(1);
  out = '';
  await chat(['chat', 'ls'], []);
  expect(out).toMatch(new RegExp(`^${id} .* m2  first question\n$`));
  await chat(['chat', 'rm', id], []);
  expect(saved()).toHaveLength(0);
  await expect(chat(['chat', '--resume'], [])).rejects.toThrow(/no saved chats/);
  await expect(chat(['chat', 'rm', id], [])).rejects.toThrow(/no chat with id/);
});

test('ids cannot reach other files, and damaged chats are reported', async () => {
  await serve(() => ['ok']);
  await expect(chat(['chat', 'rm', '../config'], [])).rejects.toThrow(/not a chat id/);
  await expect(chat(['chat', '--resume', '../config'], [])).rejects.toThrow(/not a chat id/);
  await chat(['chat', 'hi'], []);
  const { id } = saved()[0]!;
  writeFileSync(join(dir, 'conversations', `${id}.json`), '{"id":');
  await expect(chat(['chat', '--resume', id], [])).rejects.toThrow(/damaged/);
  await chat(['chat', 'rm', '--all'], []);
  expect(saved()).toHaveLength(0);
});

test('a failed message is not kept, and the chat goes on', async () => {
  await serve((n) => (n === 1 ? null : ['fine']));
  await chat(['chat'], ['one', 'two']);
  expect(err).toContain('error: API error 500: broken');
  expect(requests[1]!.messages).toEqual([{ role: 'user', content: 'two' }]);
});

test('Ctrl+C stops an answer and keeps what arrived', async () => {
  await serve((n) => (n === 1 ? ['partial', 'hang'] : ['done']));
  const write = vi.mocked(process.stdout.write);
  write.mockImplementation((chunk) => {
    out += String(chunk);
    if (out === 'partial') setImmediate(() => process.emit('SIGINT'));
    return true;
  });
  await chat(['chat'], ['one', 'two']);
  expect(err).toContain('(stopped)');
  expect(out).toBe('partial\ndone\n');
  expect(requests[1]!.messages[1]).toEqual({ role: 'assistant', content: 'partial' });
  expect(process.listenerCount('SIGINT')).toBe(0);
});

test('slash commands change the chat', async () => {
  await serve(() => ['ok']);
  await chat(['chat', '--no-save'], ['/system Be brief.', '/model m9', 'hi', '/new', '/system -', '/nope', '//nope', '/etc/hosts is what?', '/exit', 'never']);
  expect(requests.map((r) => [r.model, r.messages.map((m) => m.content)])).toEqual([
    ['m9', ['Be brief.', 'hi']],
    ['m9', ['/nope']],
    ['m9', ['/nope', 'ok', '/etc/hosts is what?']],
  ]);
  expect(err).toContain('unknown command /nope');
  expect(() => saved()).toThrow(/ENOENT/);
});

test('options before `chat`, piped text and --no-stream', async () => {
  await serve(() => ['ok']);
  await chat(['-m', 'm3', 'chat', '--no-stream', 'Summarize'], ['/usage'], 'some notes\n');
  expect(requests[0]).toMatchObject({ model: 'm3', messages: [{ role: 'user', content: 'Summarize\n\nsome notes' }] });
  expect(requests[0]!.stream).toBeUndefined();
  expect(err).toContain('3 tokens in, 2 tokens out');
});

test('old messages are dropped when the history is too long', () => {
  const messages = ['aaaa', 'bbbb', 'cc', 'dd', 'ee'].map((content, i) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), content }));
  expect(recentMessages(messages, 100)).toEqual(messages);
  expect(recentMessages(messages, 10)).toEqual(messages.slice(2)); // never starts with an assistant message
  expect(recentMessages(messages, 1)).toEqual(messages.slice(4)); // the new message is always sent
});

test('only known commands with arguments are commands', () => {
  expect(parseCommand('/model gpt-5')).toEqual({ name: 'model', value: 'gpt-5' });
  expect(parseCommand('/oops')).toEqual({ name: 'oops', value: '' });
  for (const text of ['hi', '/etc/passwd', '/usr is a directory', '//model', '1/2']) expect(parseCommand(text)).toBeUndefined();
});
