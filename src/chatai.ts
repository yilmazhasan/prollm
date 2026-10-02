import type { Profile } from './settings.js';

interface ChatResponse {
  choices?: { message?: { content?: string | null; refusal?: string | null } }[];
  error?: { message?: string };
}

/** Sends one prompt to the Chat Completions endpoint and returns the reply text. */
export default async function chatai(profile: Profile, prompt: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const apiKey = profile.apiKey || process.env.PROLLM_API_KEY;
  if (!apiKey) {
    throw new Error('no API key: set one with `prollm profile configure --api-key <key>` or export PROLLM_API_KEY');
  }

  const messages = [
    ...(profile.systemPrompt ? [{ role: 'system', content: profile.systemPrompt }] : []),
    { role: 'user', content: prompt },
  ];
  const body = {
    model: profile.model,
    messages,
    temperature: profile.temperature,
    top_p: profile.topP,
    max_completion_tokens: profile.maxTokens,
  };

  const url = `${profile.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
    });
  } catch (err) {
    const cause = (err as Error).cause as Error | undefined;
    throw new Error(`could not reach ${url}: ${cause?.message || (err as Error).message}`, { cause: err });
  }

  const text = await res.text();
  let data: ChatResponse | undefined;
  try {
    data = JSON.parse(text) as ChatResponse;
  } catch {
    // non-JSON body, handled below
  }
  if (!res.ok) {
    const detail = data?.error?.message || text.trim().slice(0, 300) || res.statusText;
    throw new Error(`API error ${res.status}: ${detail}`);
  }
  const message = data?.choices?.[0]?.message;
  if (message?.content) return message.content;
  if (message?.refusal) throw new Error(`the model refused: ${message.refusal}`);
  throw new Error(`unexpected response from ${url}: no message content`);
}
