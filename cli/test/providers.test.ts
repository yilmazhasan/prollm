import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { detectProfile, findProvider, isLoopback, presetProfile, resolveApiKey } from '../src/providers.js';
import { hideKeys } from './helpers.js';

let dir: string;
let restore: () => void;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'prollm-test-'));
  restore = hideKeys(join(dir, 'claude'));
});
afterEach(() => {
  restore();
  rmSync(dir, { recursive: true, force: true });
});

const anthropic = () => presetProfile(findProvider('anthropic')!);
const writeClaudeSettings = (settingsDir: string, settings: unknown) => {
  mkdirSync(settingsDir, { recursive: true });
  writeFileSync(join(settingsDir, 'settings.json'), JSON.stringify(settings));
};

test('the profile key wins, then $PROLLM_API_KEY, then the provider variable', () => {
  process.env.ANTHROPIC_API_KEY = 'sk-ant';
  expect(resolveApiKey(anthropic())).toEqual({ key: 'sk-ant', source: '$ANTHROPIC_API_KEY' });
  process.env.PROLLM_API_KEY = 'sk-prollm';
  expect(resolveApiKey(anthropic())?.source).toBe('$PROLLM_API_KEY');
  expect(resolveApiKey({ ...anthropic(), apiKey: 'sk-own' })?.key).toBe('sk-own');
});

test('provider keys are never sent to another host', () => {
  process.env.ANTHROPIC_API_KEY = 'sk-ant';
  process.env.OPENAI_API_KEY = 'sk-openai';
  writeClaudeSettings(join(dir, 'claude'), { env: { ANTHROPIC_API_KEY: 'sk-file' } });
  expect(resolveApiKey({ ...anthropic(), baseUrl: 'https://evil.example/v1' })).toBeUndefined();
  expect(resolveApiKey({ ...anthropic(), baseUrl: 'https://api.anthropic.com.evil.example/v1' })).toBeUndefined();
  expect(resolveApiKey(presetProfile(findProvider('openai')!))?.key).toBe('sk-openai');
});

test('a Claude key is read from settings.json in ~/.claude or a given dir', () => {
  expect(resolveApiKey(anthropic())).toBeUndefined();
  writeClaudeSettings(join(dir, 'claude'), { env: { ANTHROPIC_API_KEY: 'sk-default' } });
  expect(resolveApiKey(anthropic())).toEqual({ key: 'sk-default', source: join(dir, 'claude', 'settings.json') });
  writeClaudeSettings(join(dir, 'other'), { env: { ANTHROPIC_API_KEY: 'sk-other' } });
  expect(resolveApiKey({ ...anthropic(), claudeDir: join(dir, 'other') })?.key).toBe('sk-other');
});

test('the Claude Code login is not used as an API key', () => {
  mkdirSync(join(dir, 'claude'));
  writeFileSync(join(dir, 'claude', '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'oauth' } }));
  expect(resolveApiKey(anthropic())).toBeUndefined();
});

test('with no profile, a key in the environment picks the provider', () => {
  expect(detectProfile()).toBeUndefined();
  process.env.ANTHROPIC_API_KEY = 'sk-ant';
  expect(detectProfile()?.provider.id).toBe('anthropic');
  process.env.OPENAI_API_KEY = 'sk-openai';
  expect(detectProfile()?.provider.id).toBe('openai');
});

test('loopback detection', () => {
  expect(isLoopback('http://localhost:11434/v1')).toBe(true);
  expect(isLoopback('http://127.0.0.1:1234/v1')).toBe(true);
  expect(isLoopback('http://[::1]:8080/v1')).toBe(true);
  expect(isLoopback('http://localhost.evil.example/v1')).toBe(false);
  expect(isLoopback('http://192.168.1.5/v1')).toBe(false);
});
