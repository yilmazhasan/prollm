import { expect, test } from 'vitest';
import { colorizeJson, formatResponse } from '../src/output.js';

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
