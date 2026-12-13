import { PassThrough } from 'node:stream';
import { createInterface } from 'node:readline';
import { expect, test } from 'vitest';
import { attachMenu, matching, menuRows, type SlashCommand } from '../src/menu.js';

const commands: SlashCommand[] = [
  { name: 'help', description: 'show help' },
  { name: 'history', description: 'show history' },
  { name: 'model', args: '[name]', description: 'change the model' },
];
const names = (line: string) => matching(line, commands).map((c) => c.name);

test('the list narrows as a command is typed', () => {
  expect(names('/')).toEqual(['help', 'history', 'model']);
  expect(names('/H')).toEqual(['help', 'history']);
  expect(names('/model')).toEqual(['model']);
  for (const line of ['', 'hi', '/x', '//', '/model gpt', '/etc/hosts', ' /']) expect(names(line)).toEqual([]);
});

test('rows fit the terminal and keep the selected one visible', () => {
  expect(menuRows(commands, 0, 80, 3, false)[2]).toBe('  /model [name]  change the model');
  expect(menuRows(commands, 2, 12, 1, false)).toEqual(['❯ /model [n']);
  expect(menuRows(commands, 1, 80, 2, false).some((row) => row.startsWith('❯ /history'))).toBe(true);
});

async function type(keys: string[], enabled = true): Promise<{ lines: string[]; line: string }> {
  const input = new PassThrough();
  const output = Object.assign(new PassThrough(), { columns: 80, rows: 24, isTTY: true }) as unknown as NodeJS.WriteStream;
  output.resume();
  const rl = createInterface({ input, output, terminal: true, history: ['earlier'], prompt: '> ' });
  const lines: string[] = [];
  rl.on('line', (line) => lines.push(line));
  attachMenu(rl, output, commands, () => enabled);
  rl.prompt();
  for (const key of keys) {
    input.write(key);
    await new Promise((resolve) => setTimeout(resolve, key === '\x1b' ? 600 : 5));
  }
  const { line } = rl;
  rl.close();
  return { lines, line };
}
const UP = '\x1b[A';
const DOWN = '\x1b[B';

test('arrows choose and Enter runs', async () => {
  expect((await type(['/', DOWN, '\r'])).lines).toEqual(['/history']);
  expect((await type(['/', UP, '\r'])).lines).toEqual(['/model']);
  expect((await type(['/', 'h', 'i', '\r'])).lines).toEqual(['/history']);
  expect((await type(['/', DOWN, DOWN, 'h', '\r'])).lines).toEqual(['/help']); // typing starts at the top again
});

test('Tab fills the command in, ready for its argument', async () => {
  expect((await type(['/', 'm', '\t'])).line).toBe('/model ');
  expect((await type(['/', 'm', '\t', 'x', '\r'])).lines).toEqual(['/model x']);
  expect((await type(['/', '\t', '\r'])).lines).toEqual(['/help']);
});

test('Esc closes the list until the line is empty again', async () => {
  expect((await type(['/', 'h', '\x1b', '\r'])).lines).toEqual(['/h']);
  expect((await type(['/', '\x1b', '\x7f', '/', DOWN, '\r'])).lines).toEqual(['/history']);
});

test('without a list, keys work as always', async () => {
  expect((await type([UP, '\r'])).lines).toEqual(['earlier']);
  expect((await type(['/', 'e', 't', 'c', '\r'])).lines).toEqual(['/etc']);
  expect((await type(['/', DOWN, '\r'], false)).lines).toEqual(['/']);
});
