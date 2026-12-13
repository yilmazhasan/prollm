import { openSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { ReadStream } from 'node:tty';
import { attachMenu, type SlashCommand } from './menu.js';

/** How long to wait for more lines: pasted text arrives all at once, typed lines do not. */
const PASTE_GAP = 30;

/** The keyboard, even when stdin is a pipe: `cat notes.md | prollm chat`. */
function openKeyboard(): ReadStream {
  if (process.stdin.isTTY) return process.stdin as unknown as ReadStream;
  try {
    return new ReadStream(openSync(process.platform === 'win32' ? '\\\\.\\CONIN$' : '/dev/tty', 'r'));
  } catch (err) {
    throw new Error('chat needs an interactive terminal; for a single question use `prollm <prompt>`', { cause: err });
  }
}

/** Reads messages from the terminal. `read` resolves to undefined when the user wants to leave. */
export function openTerminal(commands: SlashCommand[]): { read: () => Promise<string | undefined>; close: () => void } {
  const keyboard = openKeyboard();
  const history: string[] = []; // newest first, as readline wants it

  // Each message gets its own readline interface. In between, the terminal is in
  // its normal mode, so Ctrl+C while an answer is written arrives as SIGINT.
  const read = () =>
    new Promise<string | undefined>((resolve) => {
      const rl = createInterface({ input: keyboard, output: process.stderr, terminal: true, history: [...history], prompt: '> ' });
      let lines: string[] = [];
      let timer: NodeJS.Timeout | undefined;
      let finished = false;

      const finish = (message: string | undefined) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        rl.close();
        if (message && !message.includes('\n')) history.unshift(message);
        resolve(message);
      };
      const more = () => {
        rl.setPrompt('… ');
        rl.prompt(true);
      };

      if (process.stderr.isTTY) attachMenu(rl, process.stderr, commands, () => !finished && lines.length === 0);

      rl.on('line', (line) => {
        clearTimeout(timer);
        if (line.endsWith('\\')) {
          lines.push(line.slice(0, -1));
          more();
          return;
        }
        lines.push(line);
        timer = setTimeout(() => {
          // A paste that does not end in a newline: its last line waits for Enter.
          if (rl.line) more();
          else finish(lines.join('\n'));
        }, PASTE_GAP);
      });
      rl.on('SIGINT', () => {
        if (!rl.line && lines.length === 0) {
          process.stderr.write('\n');
          finish(undefined);
          return;
        }
        // Ctrl+C on a half-written message only clears it.
        clearTimeout(timer);
        lines = [];
        rl.write(null, { ctrl: true, name: 'e' });
        rl.write(null, { ctrl: true, name: 'u' });
        process.stderr.write('\n');
        rl.setPrompt('> ');
        rl.prompt();
      });
      // Ctrl+D
      rl.on('close', () => {
        if (!finished) process.stderr.write('\n');
        finish(lines.length > 0 ? lines.join('\n') : undefined);
      });
      rl.prompt();
    });

  return {
    read,
    close: () => {
      if (keyboard === (process.stdin as unknown as ReadStream)) process.stdin.unref?.();
      else keyboard.destroy();
    },
  };
}
