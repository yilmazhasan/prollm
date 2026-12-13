export const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_MODEL = 'gpt-4o-mini';
export const DEFAULT_TIMEOUT = 600;
/** Roughly 100,000 tokens of English. */
export const DEFAULT_CHAT_LIMIT = 400_000;

export interface Profile {
  apiKey: string;
  systemPrompt: string;
  baseUrl: string;
  model: string;
  /** Unset numeric settings are not sent, so the API's own default applies. */
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  /** Seconds to wait for the API; unset means DEFAULT_TIMEOUT. */
  timeout?: number;
  /** Most characters of history sent with a chat message; unset means DEFAULT_CHAT_LIMIT. */
  chatLimit?: number;
  copy: boolean;
  /** Show the answer as it is written, when printing to a terminal. */
  stream: boolean;
  formatJson: boolean;
  /** Where to look for a Claude API key; blank means $CLAUDE_CONFIG_DIR or ~/.claude. */
  claudeDir: string;
}

export type SettingValue = string | number | boolean | undefined;

export interface Setting {
  key: keyof Profile;
  label: string;
  kind: 'string' | 'secret' | 'number' | 'boolean';
  description: string;
  /** Advanced settings are only asked after answering yes to "more?". */
  advanced: boolean;
  required?: boolean;
  url?: boolean;
  integer?: boolean;
  min?: number;
  max?: number;
  /** Shown instead of a blank value. */
  emptyLabel?: string;
}

/** Single source of truth for the interactive prompts and the `configure` flags. */
export const SETTINGS: Setting[] = [
  { key: 'apiKey', label: 'API_KEY', kind: 'secret', advanced: false, description: 'API key (blank falls back to $PROLLM_API_KEY)' },
  { key: 'systemPrompt', label: 'SYSTEM_PROMPT', kind: 'string', advanced: false, description: 'system prompt sent with every request' },
  { key: 'baseUrl', label: 'BASE_URL', kind: 'string', advanced: false, required: true, url: true, description: 'API base URL' },
  { key: 'model', label: 'MODEL', kind: 'string', advanced: true, required: true, description: 'model name' },
  { key: 'temperature', label: 'TEMPERATURE', kind: 'number', advanced: true, min: 0, max: 2, description: 'sampling temperature, 0-2' },
  { key: 'topP', label: 'TOP_P', kind: 'number', advanced: true, min: 0, max: 1, description: 'nucleus sampling, 0-1' },
  { key: 'maxTokens', label: 'MAX_TOKENS', kind: 'number', advanced: true, integer: true, min: 1, description: 'maximum tokens in the response' },
  { key: 'timeout', label: 'TIMEOUT', kind: 'number', advanced: true, min: 1, emptyLabel: `${DEFAULT_TIMEOUT}s`, description: `seconds to wait for a response (default ${DEFAULT_TIMEOUT})` },
  { key: 'chatLimit', label: 'CHAT_LIMIT', kind: 'number', advanced: true, integer: true, min: 1, emptyLabel: `${DEFAULT_CHAT_LIMIT} characters`, description: `characters of history sent in a chat (default ${DEFAULT_CHAT_LIMIT})` },
  { key: 'copy', label: 'COPY_TO_CLIPBOARD', kind: 'boolean', advanced: true, description: 'copy each response to the clipboard' },
  { key: 'stream', label: 'STREAM', kind: 'boolean', advanced: true, description: 'show answers as they are written (in a terminal)' },
  { key: 'formatJson', label: 'FORMAT_JSON', kind: 'boolean', advanced: true, description: 'pretty-print responses that are JSON' },
  {
    key: 'claudeDir',
    label: 'CLAUDE_DIR',
    kind: 'string',
    advanced: true,
    emptyLabel: '(auto: $CLAUDE_CONFIG_DIR or ~/.claude)',
    description: 'Claude config dir whose settings.json holds ANTHROPIC_API_KEY (api.anthropic.com only)',
  },
];

export function newProfile(): Profile {
  return {
    apiKey: '',
    systemPrompt: '',
    baseUrl: DEFAULT_BASE_URL,
    model: DEFAULT_MODEL,
    copy: true,
    stream: true,
    formatJson: true,
    claudeDir: '',
  };
}

/** `apiKey` -> `api-key` */
export function flagName(setting: Setting): string {
  return setting.key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/** Validates and converts text input for a setting. A blank optional number means "unset". */
export function parseSetting(setting: Setting, raw: string): SettingValue {
  const text = raw.trim();
  if (setting.kind === 'number') {
    if (text === '') return undefined;
    const n = Number(text);
    if (Number.isNaN(n)) throw new Error(`${setting.label} must be a number`);
    if (setting.integer && !Number.isInteger(n)) throw new Error(`${setting.label} must be a whole number`);
    if (setting.min !== undefined && n < setting.min) throw new Error(`${setting.label} must be at least ${setting.min}`);
    if (setting.max !== undefined && n > setting.max) throw new Error(`${setting.label} must be at most ${setting.max}`);
    return n;
  }
  if (setting.required && text === '') throw new Error(`${setting.label} cannot be empty`);
  if (setting.url) {
    if (!URL.canParse(text) || !/^https?:$/.test(new URL(text).protocol)) {
      throw new Error(`${setting.label} must be an http(s) URL`);
    }
    return text.replace(/\/+$/, '');
  }
  // Keep the system prompt's own whitespace; trim everything else.
  return setting.key === 'systemPrompt' ? raw : text;
}

export function setSetting(profile: Profile, setting: Setting, value: SettingValue): void {
  const bag = profile as unknown as Record<string, SettingValue>;
  if (value === undefined) delete bag[setting.key];
  else bag[setting.key] = value;
}
