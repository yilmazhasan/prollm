import { expect, test } from 'vitest';
import { colorizeJson, extractJson, formatResponse, stripControls } from '../src/output.js';

const pretty = '{\n  "city": "Paris",\n  "tags": [\n    1,\n    true\n  ]\n}';

test('JSON responses are pretty-printed', () => {
  expect(formatResponse('{"city":"Paris","tags":[1,true]}')).toEqual({ text: pretty, isJson: true });
});

test('JSON inside a single code fence is unwrapped', () => {
  expect(formatResponse('```json\n{"city":"Paris","tags":[1,true]}\n```\n')).toEqual({ text: pretty, isJson: true });
});

test('everything else is left alone', () => {
  for (const text of ['Paris', '42', '"Paris"', '{not json}', 'Here you go: {"a":1}', '```js\nlet a = 1;\n```']) {
    expect(formatResponse(text)).toEqual({ text, isJson: false });
  }
});

test('coloring does not change the text', () => {
  // eslint-disable-next-line no-control-regex
  expect(colorizeJson(pretty).replace(/\x1b\[\d+m/g, '')).toBe(pretty);
});

test('JSON mode accepts any JSON value', () => {
  expect(extractJson('42')).toBeUndefined();
  expect(extractJson('42', true)).toEqual({ value: 42 });
  expect(extractJson('not json', true)).toBeUndefined();
});

test('escape sequences and control characters are removed for terminals', () => {
  const evil = 'ok\x1b]52;c;ZXZpbA==\x07 \x1b[2J\x1b]0;title\x1b\\done\r\nnext\x07\tend\x9b31m';
  expect(stripControls(evil)).toBe('ok done\nnext\tend');
  expect(stripControls('plain\ntext')).toBe('plain\ntext');
});
