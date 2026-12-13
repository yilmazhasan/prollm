import { expect, test } from 'vitest';
import { flagName, parseSetting, SETTINGS, type Setting } from '../src/settings.js';

const setting = (key: string): Setting => SETTINGS.find((s) => s.key === key)!;

test('flag names are kebab-case', () => {
  expect(flagName(setting('apiKey'))).toBe('api-key');
  expect(flagName(setting('maxTokens'))).toBe('max-tokens');
});

test('numbers are validated, blank means unset', () => {
  expect(parseSetting(setting('temperature'), '0.7')).toBe(0.7);
  expect(parseSetting(setting('temperature'), '')).toBeUndefined();
  expect(() => parseSetting(setting('temperature'), '3')).toThrow(/at most 2/);
  expect(() => parseSetting(setting('temperature'), 'hot')).toThrow(/must be a number/);
  expect(() => parseSetting(setting('maxTokens'), '1.5')).toThrow(/whole number/);
});

test('base URL must be http(s) and loses trailing slashes', () => {
  expect(parseSetting(setting('baseUrl'), 'http://localhost:11434/v1/')).toBe('http://localhost:11434/v1');
  expect(() => parseSetting(setting('baseUrl'), 'localhost')).toThrow(/http\(s\) URL/);
  expect(() => parseSetting(setting('baseUrl'), '')).toThrow(/cannot be empty/);
});
