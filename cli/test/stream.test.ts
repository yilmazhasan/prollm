import { afterEach, expect, test } from 'vitest';
import chatai from '../src/chatai.js';
import { newProfile } from '../src/settings.js';
import { StreamPrinter } from '../src/stream.js';
import { delta, fakeApi, fakeStream, type FakeApi } from './helpers.js';

const DONE = 'data: [DONE]\n\n';
let api: FakeApi | undefined;
afterEach(async () => {
  await api?.close();
  api = undefined;
});

async function ask(server: FakeApi, timeout?: number) {
  api = server;
  const pieces: string[] = [];
  const reply = await chatai({ ...newProfile(), apiKey: 'k', baseUrl: server.url, timeout }, 'hi', {
    onText: (text) => pieces.push(text),
  });
  return { reply, pieces };
}

function print(chunks: string[], options = { clean: true, holdJson: true }) {
  const writes: string[] = [];
  const printer = new StreamPrinter((text) => writes.push(text), options);
  for (const chunk of chunks) printer.push(chunk);
  printer.end();
  return { text: writes.join(''), writes, started: printer.started };
}

test('a streamed reply arrives in pieces', async () => {
  const { reply, pieces } = await ask(await fakeStream([': comment\n\n', delta('Hel'), delta('lo'), DONE]));
  expect(pieces).toEqual(['Hel', 'lo']);
  expect(reply).toEqual({ content: 'Hello', toolCalls: [] });
  expect(api!.requests[0]!.body.stream).toBe(true);
});

test('events and characters can be split anywhere', async () => {
  const bytes = Buffer.from(`${delta('çay ☕')}${DONE}`.replaceAll('\n', '\r\n'));
  const { reply } = await ask(await fakeStream([...bytes].map((byte) => Uint8Array.of(byte))));
  expect(reply.content).toBe('çay ☕');
});

test('errors and dropped connections are reported', async () => {
  await expect(ask(await fakeStream([delta('Hi'), 'data: {"error":{"message":"overloaded"}}\n\n']))).rejects.toThrow('API error: overloaded');
  await api!.close();
  await expect(ask(await fakeStream([delta('Hi')]))).rejects.toThrow(/before the answer was complete/);
});

test('the timeout limits silence, not the length of the answer', async () => {
  const slow = Array.from({ length: 60 }, () => delta('x'));
  const { reply } = await ask(await fakeStream([...slow, DONE]), 0.2);
  expect(reply.content).toHaveLength(60);
});

test('a server that does not stream still works', async () => {
  const { reply, pieces } = await ask(await fakeApi('Paris'));
  expect(reply.content).toBe('Paris');
  expect(pieces).toEqual(['Paris']);
});

test('text is printed as it comes and ends in one newline', () => {
  expect(print(['\n Hel', 'lo \n', '\nworld', '\n\n']).writes).toEqual(['Hel', 'lo', ' \n\nworld', '\n']);
});

test('possible JSON is held back, other code is not', () => {
  for (const chunks of [['{"a"', ':1}'], ['`', '``js', 'on\n[1]\n```'], ['```\n', '{}\n```']]) {
    expect(print(chunks)).toEqual({ text: '', writes: [], started: false });
  }
  expect(print(['``', '`js\nlet a']).text).toBe('```js\nlet a\n');
  expect(print(['`ls` lists']).text).toBe('`ls` lists\n');
  expect(print(['{"a":1}'], { clean: true, holdJson: false }).text).toBe('{"a":1}\n');
});

test('escape sequences are removed however they are split', () => {
  const evil = 'ok\x1b]52;c;ZXZpbA==\x07 \x1b[2J\x1b]0;title\x1b\\done\r\nnext\x9b31m!';
  expect(print([...evil]).text).toBe('ok done\nnext!\n');
  for (let i = 1; i < evil.length; i++) {
    expect(print([evil.slice(0, i), evil.slice(i)]).text).toBe('ok done\nnext!\n');
  }
  expect(print([...evil], { clean: false, holdJson: true }).text).toBe(`${evil}\n`);
});
