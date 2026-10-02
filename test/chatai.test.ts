import { afterEach, expect, test } from 'vitest';
import chatai from '../src/chatai.js';
import { newProfile } from '../src/settings.js';
import { fakeApi, type FakeApi } from './helpers.js';

let api: FakeApi | undefined;
afterEach(async () => {
  await api?.close();
  api = undefined;
});

test('sends the prompt, system prompt and only the settings that are set', async () => {
  api = await fakeApi('Paris');
  const profile = { ...newProfile(), apiKey: 'sk-1', baseUrl: api.url, systemPrompt: 'Be brief.', maxTokens: 50 };
  expect(await chatai(profile, 'Capital of France?')).toBe('Paris');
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

test('a missing API key fails before any request', async () => {
  const saved = process.env.PROLLM_API_KEY;
  delete process.env.PROLLM_API_KEY;
  try {
    await expect(chatai(newProfile(), 'hi')).rejects.toThrow(/no API key/);
  } finally {
    if (saved !== undefined) process.env.PROLLM_API_KEY = saved;
  }
});
