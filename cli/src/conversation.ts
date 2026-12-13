import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Message } from './chatai.js';
import { configDir, writePrivate } from './config.js';

export interface Conversation {
  id: string;
  /** Unset when the profile came from a key in the environment. */
  profile?: string;
  model: string;
  systemPrompt: string;
  messages: Message[];
  createdAt: string;
  updatedAt: string;
}

// Ids become file names, so nothing else may get through.
const ID = /^\d{8}-[0-9a-f]{6}$/;

const dir = () => join(configDir(), 'conversations');

function pathOf(id: string): string {
  if (!ID.test(id)) throw new Error(`"${id}" is not a chat id; see \`prollm chat ls\``);
  return join(dir(), `${id}.json`);
}

export function newConversation(from: Pick<Conversation, 'profile' | 'model' | 'systemPrompt'>): Conversation {
  const now = new Date().toISOString();
  return { ...from, id: `${now.slice(0, 10).replaceAll('-', '')}-${randomBytes(3).toString('hex')}`, messages: [], createdAt: now, updatedAt: now };
}

export function saveConversation(conversation: Conversation): void {
  conversation.updatedAt = new Date().toISOString();
  writePrivate(pathOf(conversation.id), `${JSON.stringify(conversation, null, 2)}\n`);
}

function isConversation(value: unknown, id: string): value is Conversation {
  const c = value as Conversation | null;
  return (
    typeof c === 'object' && c !== null && c.id === id &&
    typeof c.model === 'string' && typeof c.systemPrompt === 'string' && typeof c.updatedAt === 'string' &&
    (c.profile === undefined || typeof c.profile === 'string') &&
    Array.isArray(c.messages) &&
    c.messages.every((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string')
  );
}

export function loadConversation(id: string): Conversation {
  const path = pathOf(id);
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`no chat with id ${id}; see \`prollm chat ls\``, { cause: err });
    if (!(err instanceof SyntaxError)) throw err;
  }
  if (!isConversation(value, id)) throw new Error(`${path} is damaged; delete it with \`prollm chat rm ${id}\``);
  return value;
}

/** Every saved chat, most recently used first; unreadable files are left out. */
export function listConversations(): Conversation[] {
  return savedIds()
    .flatMap((id) => {
      try {
        return [loadConversation(id)];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function savedIds(): string[] {
  try {
    return readdirSync(dir()).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).filter((id) => ID.test(id));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

export function removeConversation(id: string): void {
  const path = pathOf(id);
  if (!savedIds().includes(id)) throw new Error(`no chat with id ${id}; see \`prollm chat ls\``);
  rmSync(path);
}

/**
 * The newest messages that fit in `limit` characters. Always starts with a
 * user message, as servers expect, and always includes the last one.
 */
export function recentMessages(messages: Message[], limit: number): Message[] {
  let start = messages.length - 1;
  let size = messages[start]?.content.length ?? 0;
  for (let i = start - 1; i >= 0; i--) {
    size += messages[i]!.content.length;
    if (size > limit) break;
    if (messages[i]!.role === 'user') start = i;
  }
  return messages.slice(Math.max(start, 0));
}
