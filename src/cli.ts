import { fstatSync } from 'node:fs';
import { createRequire } from 'node:module';
import { text as readAll } from 'node:stream/consumers';
import clipboard from 'clipboardy';
import { Command } from 'commander';
import { loadConfig, resolveProfile } from './config.js';
import chatai from './chatai.js';
import { colorizeJson, formatResponse, useColor } from './output.js';
import { profileCommand } from './profile.js';

interface PromptOptions {
  profile?: string;
  model?: string;
  systemPrompt?: string;
  copy?: boolean;
}

/** Returns piped or redirected stdin, or '' when there is none. */
export type ReadStdin = () => Promise<string>;

// Only a pipe or a file counts as input. Waiting on any non-TTY stdin would
// hang forever under task runners that leave stdin open but never write to it.
const readStdin: ReadStdin = async () => {
  if (process.stdin.isTTY) return '';
  try {
    const stat = fstatSync(0);
    if (!stat.isFIFO() && !stat.isFile()) return '';
  } catch {
    return '';
  }
  return readAll(process.stdin);
};

const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

function spinner(): () => void {
  const err = process.stderr;
  if (!err.isTTY) return () => {};
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  let i = 0;
  const timer = setInterval(() => err.write(`\r${frames[i++ % frames.length]} `), 80);
  return () => {
    clearInterval(timer);
    err.write('\r\x1b[K');
  };
}

function note(message: string): void {
  const dim = useColor(process.stderr);
  process.stderr.write(dim ? `\x1b[2m${message}\x1b[0m\n` : `${message}\n`);
}

async function prompt(words: string[], opts: PromptOptions, stdin: ReadStdin, help: () => void): Promise<void> {
  // Piped input is appended to the prompt: `cat notes.md | prollm summarize this`
  const piped = (await stdin()).trim();
  const question = [words.join(' ').trim(), piped].filter(Boolean).join('\n\n');
  if (!question) return help();

  const { profile: saved } = resolveProfile(loadConfig(), opts.profile);
  const profile = {
    ...saved,
    ...(opts.model !== undefined && { model: opts.model }),
    ...(opts.systemPrompt !== undefined && { systemPrompt: opts.systemPrompt }),
    ...(opts.copy !== undefined && { copy: opts.copy }),
  };

  const stop = spinner();
  let answer: string;
  try {
    answer = await chatai(profile, question);
  } finally {
    stop();
  }

  const out = profile.formatJson ? formatResponse(answer) : { text: answer.trim(), isJson: false };
  process.stdout.write(`${out.isJson && useColor(process.stdout) ? colorizeJson(out.text) : out.text}\n`);

  if (profile.copy) {
    try {
      await clipboard.write(out.text);
      if (process.stderr.isTTY) note('(copied to clipboard)');
    } catch (err) {
      note(`(not copied to clipboard: ${(err as Error).message.split('\n')[0]})`);
    }
  }
}

export async function run(argv: string[], stdin: ReadStdin = readStdin): Promise<void> {
  // Everything after `--` is prompt text, even if it looks like a command or
  // an option. Commander would still treat `-- profile` as the subcommand.
  const dash = argv.indexOf('--');
  const literal = dash === -1 ? [] : argv.slice(dash + 1);
  const args = dash === -1 ? argv : argv.slice(0, dash);

  const program = new Command('prollm')
    .description('Prompt AI (OpenAI Compatible) from your terminal.')
    .version(version, '-v, --version')
    .argument('[prompt...]', 'the prompt; quotes are optional')
    .option('-p, --profile <name>', 'use this profile instead of the default')
    .option('-m, --model <model>', 'override the model for this prompt')
    .option('-s, --system-prompt <text>', 'override the system prompt for this prompt')
    .option('--copy', 'copy the response to the clipboard')
    .option('--no-copy', 'do not copy the response to the clipboard')
    // Options are only read before the first word of the prompt, so the
    // prompt itself can contain things like "-m" without being parsed.
    .enablePositionalOptions()
    .passThroughOptions()
    // `prollm help me with ...` is a prompt, not a command.
    .helpCommand(false)
    .addHelpText(
      'after',
      '\nExamples:\n' +
        '  $ prollm What is the capital of France?\n' +
        "  $ prollm -p work 'Summarize this' < notes.md\n" +
        '  $ prollm -- profile is a word I want to ask about\n' +
        '  $ prollm profile new',
    )
    .action((words: string[], opts: PromptOptions) => {
      // A `--` in the middle of a prompt is just part of the prompt.
      const all = words.length > 0 && dash !== -1 ? [...words, '--', ...literal] : [...words, ...literal];
      return prompt(all, opts, stdin, () => program.outputHelp());
    });

  program.addCommand(profileCommand());
  await program.parseAsync(args, { from: 'user' });
}
