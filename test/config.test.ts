import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { configPath, loadConfig, removeProfile, resolveProfile, saveConfig, setDefault } from '../src/config.js';
import { DEFAULT_MODEL, newProfile } from '../src/settings.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'prollm-test-'));
  process.env.PROLLM_CONFIG_DIR = join(dir, 'nested');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('a missing config file means no profiles', () => {
  expect(loadConfig()).toEqual({ profiles: {} });
  expect(() => resolveProfile(loadConfig())).toThrow(/prollm init/);
});

test('round-trips and is only readable by the owner', () => {
  const config = { default: 'a', profiles: { a: { ...newProfile(), apiKey: 'sk-1', temperature: 0.5 } } };
  saveConfig(config);
  expect(loadConfig()).toEqual(config);
  if (process.platform !== 'win32') expect(statSync(configPath()).mode & 0o777).toBe(0o600);
});

test('profiles saved by older versions get defaults for missing settings', () => {
  saveConfig({ profiles: {} });
  writeFileSync(configPath(), JSON.stringify({ default: 'a', profiles: { a: { apiKey: 'sk-1' } } }));
  expect(resolveProfile(loadConfig()).profile.model).toBe(DEFAULT_MODEL);
});

test('a corrupt config file is reported, not overwritten', () => {
  saveConfig({ profiles: {} });
  writeFileSync(configPath(), '{oops');
  expect(() => loadConfig()).toThrow(/not valid JSON/);
});

test('default profile handling', () => {
  const config = { default: 'a', profiles: { a: newProfile(), b: newProfile() } };
  expect(resolveProfile(config).name).toBe('a');
  expect(resolveProfile(config, 'b').name).toBe('b');
  expect(() => setDefault(config, 'nope')).toThrow(/no profile named "nope"/);
  setDefault(config, 'b');
  removeProfile(config, 'b');
  expect(config).toEqual({ default: 'a', profiles: { a: newProfile() } });
});

test('only real profiles are found, whatever the name', () => {
  saveConfig({ profiles: {} });
  writeFileSync(configPath(), '{"default":"a","profiles":{"a":{},"__proto__":{"apiKey":"x"}}}');
  const config = loadConfig();
  expect(Object.keys(config.profiles)).toEqual(['a']);
  expect(() => resolveProfile(config, 'constructor')).toThrow(/no profile named "constructor"/);
  expect(() => resolveProfile(config, 'toString')).toThrow(/no profile named/);
});

test('hand-edited values of the wrong type are reported', () => {
  saveConfig({ profiles: {} });
  writeFileSync(configPath(), JSON.stringify({ profiles: { a: { baseUrl: 42 } } }));
  expect(() => loadConfig()).toThrow(/BASE_URL of profile "a" .* must be a string/);
  writeFileSync(configPath(), '[]');
  expect(() => loadConfig()).toThrow(/not a prollm config/);
});
