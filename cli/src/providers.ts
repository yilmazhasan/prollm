import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { newProfile, type Profile } from './settings.js';

export interface Provider {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  /** Environment variable holding this provider's key; only used for its own host. */
  keyEnv?: string;
}

export const PROVIDERS: Provider[] = [
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', keyEnv: 'OPENAI_API_KEY' },
  { id: 'anthropic', label: 'Anthropic (Claude)', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-opus-5-5', keyEnv: 'ANTHROPIC_API_KEY' },
  { id: 'ollama', label: 'Ollama (local, no key)', baseUrl: 'http://localhost:11434/v1', model: 'llama3.2' },
];

const OPENAI_HOST = 'api.openai.com';
const ANTHROPIC_HOST = 'api.anthropic.com';

export function findProvider(id: string): Provider | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export function presetProfile(provider: Provider): Profile {
  return { ...newProfile(), baseUrl: provider.baseUrl, model: provider.model };
}

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname.toLowerCase() : '';
}

/** Servers known to accept `stream_options`, for token counts while streaming. */
export function reportsUsage(url: string): boolean {
  return [OPENAI_HOST, ANTHROPIC_HOST].includes(hostOf(url));
}

/** Local servers (Ollama, LM Studio, ...) usually need no key, and http is fine there. */
export function isLoopback(url: string): boolean {
  const host = hostOf(url);
  return host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) || host === '[::1]';
}

export function claudeDir(profile: Profile): string {
  const dir = profile.claudeDir || process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  return dir === '~' || dir.startsWith('~/') ? join(homedir(), dir.slice(1)) : dir;
}

/**
 * Reads ANTHROPIC_API_KEY from the `env` block of Claude Code's settings.json.
 * The Claude Code login (.credentials.json) is deliberately not used: it is a
 * subscription token for Claude Code, not an API key for other tools.
 */
function keyFromClaudeDir(dir: string): string | undefined {
  try {
    const settings = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as { env?: Record<string, unknown> };
    const key = settings?.env?.ANTHROPIC_API_KEY;
    return typeof key === 'string' && key.trim() ? key.trim() : undefined;
  } catch {
    return undefined;
  }
}

export interface FoundKey {
  key: string;
  /** Where the key came from, for messages; never the key itself. */
  source: string;
}

/**
 * The key for a profile: its own, then $PROLLM_API_KEY, then the provider's
 * usual variable. Provider keys are only used for the provider's own host, so
 * an OpenAI or Anthropic key is never sent to some other server.
 */
export function resolveApiKey(profile: Profile): FoundKey | undefined {
  const env = process.env;
  if (profile.apiKey) return { key: profile.apiKey, source: 'the profile' };
  if (env.PROLLM_API_KEY) return { key: env.PROLLM_API_KEY, source: '$PROLLM_API_KEY' };
  const host = hostOf(profile.baseUrl);
  if (host === OPENAI_HOST && env.OPENAI_API_KEY) return { key: env.OPENAI_API_KEY, source: '$OPENAI_API_KEY' };
  if (host === ANTHROPIC_HOST) {
    if (env.ANTHROPIC_API_KEY) return { key: env.ANTHROPIC_API_KEY, source: '$ANTHROPIC_API_KEY' };
    const dir = claudeDir(profile);
    const key = keyFromClaudeDir(dir);
    if (key) return { key, source: join(dir, 'settings.json') };
  }
  return undefined;
}

/** Explains how to supply a key for this profile's server. */
export function missingKeyHint(profile: Profile): string {
  const host = hostOf(profile.baseUrl);
  const extra =
    host === ANTHROPIC_HOST
      ? `, export ANTHROPIC_API_KEY, or put it in ${join(claudeDir(profile), 'settings.json')} under "env"`
      : host === OPENAI_HOST
        ? ', or export OPENAI_API_KEY'
        : '';
  return `no API key for ${host || profile.baseUrl}: run \`prollm init\`, set one with \`prollm profile configure --api-key -\`, export PROLLM_API_KEY${extra}`;
}

/** A ready-to-use profile from keys already in the environment, for running before `prollm init`. */
export function detectProfile(): { provider: Provider; profile: Profile; found: FoundKey } | undefined {
  for (const provider of PROVIDERS.filter((p) => p.keyEnv)) {
    const profile = presetProfile(provider);
    const found = resolveApiKey(profile);
    if (found) return { provider, profile, found };
  }
  return undefined;
}
