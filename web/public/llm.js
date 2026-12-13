// Talks to the providers from the browser. No DOM in here, so it can be tested with Node.

export const PROVIDERS = {
  openai: { label: 'OpenAI', url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini', temperature: true, init: 'prollm init --provider openai', profile: 'openai' },
  // Current Claude models reject `temperature`.
  anthropic: { label: 'Claude', url: 'https://api.anthropic.com/v1/messages', model: 'claude-opus-5-5', temperature: false, init: 'prollm init --provider anthropic', profile: 'anthropic' },
  mistral: {
    label: 'Mistral', url: 'https://api.mistral.ai/v1/chat/completions', model: 'mistral-small-latest', temperature: true,
    init: 'prollm init --provider custom --name mistral --base-url https://api.mistral.ai/v1 --model mistral-small-latest --api-key - < key.txt', profile: 'mistral',
  },
};

/** `messages` is the conversation so far, ending with the new message of the user. */
export function buildRequest({ provider, key, model, system, temperature, messages }) {
  const { url, temperature: hasTemperature } = PROVIDERS[provider];
  if (provider === 'anthropic') {
    return {
      url,
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: { model, max_tokens: 16000, stream: true, ...(system && { system }), messages },
    };
  }
  return {
    url,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: {
      model,
      stream: true,
      ...(hasTemperature && temperature !== undefined && { temperature }),
      messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages],
    },
  };
}

/** What one server-sent event means: { text }, { stop } or { error }. */
export function readEvent(provider, data) {
  if (data === '[DONE]') return { stop: 'done' };
  let event;
  try {
    event = JSON.parse(data);
  } catch {
    return {};
  }
  if (event.error) return { error: event.error.message ?? String(event.error) };
  if (provider === 'anthropic') {
    if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') return { text: event.delta.text };
    if (event.type === 'message_delta' && event.delta?.stop_reason) return { stop: event.delta.stop_reason };
    return {};
  }
  const choice = event.choices?.[0];
  const content = choice?.delta?.content;
  // Some Mistral models send a list of parts instead of a string.
  const text = Array.isArray(content) ? content.map((part) => (part.type === 'text' ? part.text : '')).join('') : content;
  return { ...(text && { text }), ...(choice?.delta?.refusal && { text: choice.delta.refusal }), ...(choice?.finish_reason && { stop: choice.finish_reason }) };
}

/** Sends the conversation and calls onText with each piece. Resolves to why the answer ended. */
export async function ask(options, { onText, signal, fetch: send = fetch }) {
  const { provider } = options;
  const { url, headers, body } = buildRequest(options);
  let response;
  try {
    response = await send(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new Error(`Could not reach ${PROVIDERS[provider].label}. Check your connection, or whether an extension blocks the request.`);
  }
  if (!response.ok) {
    const text = await response.text();
    let detail = text.slice(0, 300);
    try {
      const data = JSON.parse(text);
      detail = data.error?.message ?? data.message ?? data.detail ?? detail;
    } catch {
      // not JSON
    }
    if (typeof detail !== 'string') detail = JSON.stringify(detail);
    throw new Error(`${PROVIDERS[provider].label} answered ${response.status}: ${detail}`);
  }

  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  let buffer = '';
  let stop;
  for (;;) {
    const { done, value } = await reader.read();
    buffer += done ? `${decoder.decode()}\n` : decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const event = readEvent(provider, line.slice(5).trim());
      if (event.error) throw new Error(`${PROVIDERS[provider].label}: ${event.error}`);
      if (event.text) onText(event.text);
      stop = event.stop && event.stop !== 'done' ? event.stop : (stop ?? event.stop);
    }
    if (done) break;
  }
  if (!stop) throw new Error('The connection closed before the answer was complete.');
  return stop;
}

const quote = (text) => (/^[\w./:@%+=-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`);

/** The prollm command that does the same: one question, or a chat when `prompt` is undefined. */
export function commandFor({ provider, model, system, temperature, prompt }) {
  const { profile, temperature: hasTemperature } = PROVIDERS[provider];
  const parts = ['prollm', ...(prompt === undefined ? ['chat'] : []), '-p', profile, '-m', quote(model)];
  if (system) parts.push('-s', quote(system));
  if (hasTemperature && temperature !== undefined) parts.push('--temperature', String(temperature));
  if (prompt === undefined) return parts.join(' ');
  // Otherwise prollm would read these as options or commands.
  if (/^-/.test(prompt) || ['init', 'profile', 'p', 'chat'].includes(prompt)) parts.push('--');
  parts.push(quote(prompt));
  return parts.join(' ');
}
