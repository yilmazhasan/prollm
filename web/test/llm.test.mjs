import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ask, buildRequest, commandFor, PROVIDERS } from '../public/llm.js';

const base = { provider: 'openai', key: 'sk-1', model: 'm', system: '', temperature: undefined, messages: [{ role: 'user', content: 'Hi' }] };
const asked = { provider: 'openai', model: 'm', system: '', temperature: undefined };

function reply(chunks, status = 200) {
  return async () => new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
      controller.close();
    },
  }), { status });
}
async function run(options, chunks, status) {
  let text = '';
  const stop = await ask({ ...base, ...options }, { onText: (t) => (text += t), fetch: reply(chunks, status) });
  return { text, stop };
}

test('each provider gets its own request format', () => {
  const openai = buildRequest({ ...base, system: 'Be brief.', temperature: 0 });
  assert.equal(openai.headers.authorization, 'Bearer sk-1');
  assert.deepEqual(openai.body, { model: 'm', stream: true, temperature: 0, messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hi' }] });
  const claude = buildRequest({ ...base, provider: 'anthropic', system: 'Be brief.', temperature: 1 });
  assert.equal(claude.headers['x-api-key'], 'sk-1');
  assert.equal(claude.body.system, 'Be brief.');
  assert.equal('temperature' in claude.body, false);
});

test('the whole conversation is sent', () => {
  const messages = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }];
  assert.deepEqual(buildRequest({ ...base, provider: 'anthropic', messages }).body.messages, messages);
  assert.deepEqual(buildRequest({ ...base, system: 'S', messages }).body.messages, [{ role: 'system', content: 'S' }, ...messages]);
});

test('OpenAI and Mistral streams are read, wherever they are split', async () => {
  const events = `data: ${JSON.stringify({ choices: [{ delta: { content: 'çay ' } }] })}\r\n\r\ndata: ${JSON.stringify({ choices: [{ delta: { content: [{ type: 'text', text: '☕' }] }, finish_reason: 'stop' }] })}\n\ndata: [DONE]`;
  const bytes = [...new TextEncoder().encode(events)].map((b) => Uint8Array.of(b));
  assert.deepEqual(await run({}, bytes), { text: 'çay ☕', stop: 'stop' });
});

test('Claude streams skip thinking and report refusals', async () => {
  const events = [
    { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hm' } },
    { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } },
    { type: 'message_delta', delta: { stop_reason: 'refusal' } },
    { type: 'message_stop' },
  ].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  assert.deepEqual(await run({ provider: 'anthropic' }, events), { text: 'Hi', stop: 'refusal' });
});

test('errors are explained', async () => {
  await assert.rejects(run({}, ['{"error":{"message":"Wrong key"}}'], 401), /OpenAI answered 401: Wrong key/);
  await assert.rejects(run({ provider: 'mistral' }, ['{"message":"Unauthorized"}'], 401), /Mistral answered 401: Unauthorized/);
  await assert.rejects(run({}, ['data: {"error":{"message":"overloaded"}}\n\n']), /overloaded/);
  await assert.rejects(run({}, ['data: {"choices":[{"delta":{"content":"a"}}]}\n\n']), /before the answer was complete/);
});

test('the command survives the shell unchanged', () => {
  const prompt = `it's "$HOME" \`id\` $(id)\n!x; rm -rf ~ 'q'`;
  const command = commandFor({ ...asked, model: 'a b', system: "Don't", temperature: 0.2, prompt });
  const args = execFileSync('sh', ['-c', command.replace(/^prollm/, `"${process.execPath}" -e 'console.log(JSON.stringify(process.argv.slice(1)))' --`)], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(args), ['-p', 'openai', '-m', 'a b', '-s', "Don't", '--temperature', '0.2', prompt]);
  for (const word of ['init', 'chat']) assert.match(commandFor({ ...asked, prompt: word }), new RegExp(` -- ${word}$`));
  assert.equal(commandFor({ ...asked, system: 'Be brief.' }), "prollm chat -p openai -m m -s 'Be brief.'");
  assert.match(commandFor({ ...asked, prompt: '--help me' }), / -- '--help me'$/);
});

test('the security policy allows exactly the providers', () => {
  const { headers } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url)));
  const policy = headers[0].headers.find((h) => h.key === 'Content-Security-Policy').value;
  const allowed = /connect-src ([^;]+)/.exec(policy)[1].split(' ').sort();
  assert.deepEqual(allowed, Object.values(PROVIDERS).map((p) => new URL(p.url).origin).sort());
});
