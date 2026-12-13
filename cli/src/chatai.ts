import type { JsonSchemaFormat, Tool, ToolChoice } from './inputs.js';
import { isLoopback, missingKeyHint, resolveApiKey } from './providers.js';
import { DEFAULT_TIMEOUT, type Profile } from './settings.js';
import { sseData } from './stream.js';

interface ChatResponse {
  choices?: {
    message?: {
      content?: string | { type?: string; text?: string }[] | null;
      refusal?: string | null;
      tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[];
    };
  }[];
  error?: { message?: string } | string;
}

export interface ChatOptions {
  /** Defaults to whatever `resolveApiKey` finds. */
  apiKey?: string;
  tools?: Tool[];
  toolChoice?: ToolChoice;
  /** Ask for a JSON reply; a schema also describes its shape. */
  json?: boolean;
  schema?: JsonSchemaFormat;
  /** Streams the reply, calling this with each piece of text. Not for use with tools. */
  onText?: (text: string) => void;
  fetch?: typeof fetch;
}

export interface ToolCall {
  id: string;
  name: string;
  /** Parsed JSON arguments, or the raw text if the model sent invalid JSON. */
  arguments: unknown;
}

export interface Reply {
  content: string;
  toolCalls: ToolCall[];
}

/**
 * Not every server honors `response_format` (Anthropic's ignores it, and
 * OpenAI's JSON mode wants "JSON" mentioned in the messages), so JSON is
 * also asked for in the system prompt.
 */
function jsonInstruction(schema?: JsonSchemaFormat): string {
  const base = 'Reply with a single valid JSON value only: no prose, no Markdown code fences.';
  return schema ? `${base} It must conform to this JSON Schema:\n${JSON.stringify(schema.schema)}` : base;
}

function parseArguments(raw: string | undefined): unknown {
  if (!raw?.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function errorMessage(error: ChatResponse['error']): string | undefined {
  return typeof error === 'string' ? error : error?.message;
}

interface StreamEvent {
  choices?: { delta?: { content?: string | null; refusal?: string | null }; finish_reason?: string | null }[];
  error?: ChatResponse['error'];
}

/** Reads a streamed reply; `onData` is called whenever something arrives. */
async function readStream(body: ReadableStream<Uint8Array>, onText: (text: string) => void, onData: () => void): Promise<Reply> {
  let content = '';
  let refusal = '';
  let finished = false;
  for await (const data of sseData(body, onData)) {
    if (data === '[DONE]') {
      finished = true;
      break;
    }
    let event: StreamEvent;
    try {
      event = JSON.parse(data) as StreamEvent;
    } catch {
      continue;
    }
    if (event?.error) throw new ReplyError(`API error: ${errorMessage(event.error) || data.slice(0, 300)}`);
    const choice = event?.choices?.[0];
    if (choice?.finish_reason) finished = true;
    refusal += choice?.delta?.refusal ?? '';
    const text = choice?.delta?.content;
    if (text) {
      content += text;
      onText(text);
    }
  }
  if (!content && refusal) throw new ReplyError(`the model refused: ${refusal}`);
  if (!finished) throw new ReplyError('the connection closed before the answer was complete');
  if (!content) throw new ReplyError('unexpected response: no message content');
  return { content, toolCalls: [] };
}

/** A problem reported by the server, as opposed to failing to reach it. */
class ReplyError extends Error {}

/** Sends one prompt to the Chat Completions endpoint and returns the reply. */
export default async function chatai(profile: Profile, prompt: string, options: ChatOptions = {}): Promise<Reply> {
  const url = `${profile.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const apiKey = options.apiKey ?? resolveApiKey(profile)?.key;
  if (!apiKey && !isLoopback(url)) throw new Error(missingKeyHint(profile));

  const json = options.json || options.schema !== undefined;
  const system = [profile.systemPrompt, json ? jsonInstruction(options.schema) : ''].filter(Boolean).join('\n\n');
  const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }];
  const body = {
    model: profile.model,
    messages,
    temperature: profile.temperature,
    top_p: profile.topP,
    max_completion_tokens: profile.maxTokens,
    tools: options.tools,
    tool_choice: options.toolChoice,
    response_format: options.schema
      ? { type: 'json_schema', json_schema: options.schema }
      : json
        ? { type: 'json_object' }
        : undefined,
    stream: options.onText ? true : undefined,
  };

  const timeout = profile.timeout ?? DEFAULT_TIMEOUT;
  // While streaming, the limit is on silence, not on the length of the whole answer.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new DOMException('timed out', 'TimeoutError')), timeout * 1000);
  let res: Response;
  let text: string;
  try {
    res = await (options.fetch ?? fetch)(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(apiKey && { authorization: `Bearer ${apiKey}` }) },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
    // A server without streaming support answers with plain JSON, handled below.
    if (options.onText && res.ok && res.body && res.headers.get('content-type')?.includes('text/event-stream')) {
      return await readStream(res.body, options.onText, () => timer.refresh());
    }
    text = await res.text();
  } catch (err) {
    if (err instanceof ReplyError) throw err;
    if ((err as Error).name === 'TimeoutError') {
      throw new Error(`no response from ${url} within ${timeout}s (change it with \`prollm profile configure --timeout <seconds>\`)`, {
        cause: err,
      });
    }
    const cause = (err as Error).cause as Error | undefined;
    throw new Error(`could not reach ${url}: ${cause?.message || (err as Error).message}`, { cause: err });
  } finally {
    clearTimeout(timer);
  }

  let data: ChatResponse | undefined;
  try {
    data = JSON.parse(text) as ChatResponse;
  } catch {
    // non-JSON body, handled below
  }
  if (!res.ok) {
    const detail = errorMessage(data?.error) || text.trim().slice(0, 300) || res.statusText;
    throw new Error(`API error ${res.status}: ${detail}`);
  }

  const message = data?.choices?.[0]?.message;
  const content = Array.isArray(message?.content)
    ? message.content.map((part) => part?.text ?? '').join('')
    : (message?.content ?? '');
  const toolCalls = (message?.tool_calls ?? [])
    .filter((call) => call?.function?.name)
    .map((call) => ({ id: call.id ?? '', name: call.function!.name!, arguments: parseArguments(call.function!.arguments) }));
  if (content || toolCalls.length > 0) {
    if (content) options.onText?.(content);
    return { content, toolCalls };
  }
  if (message?.refusal) throw new Error(`the model refused: ${message.refusal}`);
  throw new Error(`unexpected response from ${url}: no message content`);
}
