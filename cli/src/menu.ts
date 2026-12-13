import type { Interface, Key } from 'node:readline';
import { useColor } from './output.js';

export interface SlashCommand {
  name: string;
  /** Shown after the name, such as `[text]`. */
  args?: string;
  description: string;
}

/** The commands that fit what has been typed; none once it can no longer be a command. */
export function matching(line: string, commands: SlashCommand[]): SlashCommand[] {
  const typed = /^\/([a-z]*)$/i.exec(line)?.[1]?.toLowerCase();
  return typed === undefined ? [] : commands.filter((c) => c.name.startsWith(typed));
}

export const usage = (command: SlashCommand) => `/${command.name}${command.args ? ` ${command.args}` : ''}`;

/** The rows to draw: at most `height` of them, always including the selected one. */
export function menuRows(commands: SlashCommand[], selected: number, width: number, height: number, color: boolean): string[] {
  const start = Math.max(0, Math.min(selected - Math.floor(height / 2), commands.length - height));
  const column = Math.max(...commands.map((c) => usage(c).length));
  return commands.slice(start, start + height).map((command, i) => {
    const current = start + i === selected;
    // A row that wraps would put the cursor in the wrong place afterwards.
    const text = `${current ? '❯' : ' '} ${usage(command).padEnd(column)}  ${command.description}`.slice(0, Math.max(width - 1, 1));
    if (!color) return text;
    return current ? `\x1b[36m${text}\x1b[0m` : `\x1b[2m${text}\x1b[0m`;
  });
}

type TtyWrite = (text: string | null | undefined, key: Key | undefined) => void;

/**
 * Opens a list of commands under the prompt while a `/command` is typed:
 * arrows choose, Tab completes, Enter runs, Esc closes.
 */
export function attachMenu(rl: Interface, output: NodeJS.WriteStream, commands: SlashCommand[], enabled: () => boolean): void {
  // Not documented, but it is how Node's own REPL hooks into the keys. Without it there is just no menu.
  const patched = rl as Interface & { _ttyWrite?: TtyWrite };
  if (typeof patched._ttyWrite !== 'function') return;
  const pass: TtyWrite = patched._ttyWrite.bind(rl);

  let shown: SlashCommand[] = [];
  let selected = 0;
  let dismissed = false;

  // While the menu is open the cursor is at the end of the input, so everything after it is the menu.
  const erase = () => {
    if (shown.length > 0) output.write('\x1b[J');
    shown = [];
  };
  const draw = () => {
    if (!rl.line) dismissed = false;
    const found = enabled() && !dismissed && rl.cursor === rl.line.length ? matching(rl.line, commands) : [];
    if (found.length === 0) return;
    shown = found;
    selected = Math.min(selected, found.length - 1);
    const height = Math.max(1, Math.min(found.length, (output.rows || 24) - 2));
    const rows = menuRows(found, selected, output.columns || 80, height, useColor(output));
    const { cols } = rl.getCursorPos();
    output.write(`\r\n${rows.join('\r\n')}\x1b[${rows.length}A\r${cols > 0 ? `\x1b[${cols}C` : ''}`);
  };
  const replace = (text: string) => {
    pass(null, { ctrl: true, name: 'u' });
    pass(text, {});
  };

  patched._ttyWrite = (text, key) => {
    const open = shown;
    const name = key?.ctrl ? { p: 'up', n: 'down' }[key.name ?? ''] : key?.name;
    const before = rl.line;
    erase();
    if (open.length > 0 && (name === 'up' || name === 'down')) {
      selected = (selected + (name === 'up' ? -1 : 1) + open.length) % open.length;
    } else if (open.length > 0 && name === 'escape') {
      dismissed = true;
    } else if (open.length > 0 && name === 'tab') {
      const command = open[selected]!;
      replace(`/${command.name}${command.args ? ' ' : ''}`);
      dismissed = !command.args;
    } else {
      if (open.length > 0 && name === 'return') replace(`/${open[selected]!.name}`);
      pass(text, key);
    }
    if (rl.line !== before) selected = 0;
    draw();
  };
}
