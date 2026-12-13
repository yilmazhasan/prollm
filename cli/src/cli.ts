import { fstatSync } from 'node:fs';
import { createRequire } from 'node:module';
import { text as readAll } from 'node:stream/consumers';
import clipboard from 'clipboardy';
import { Command } from 'commander';
import { configIsExposed, configPath, loadConfig, resolveProfile } from './config.js';
import chatai, { type Reply } from './chatai.js';
import { initCommand } from './init.js';
import { loadSchema, loadTools, parseToolChoice } from './inputs.js';
import { colorizeJson, extractJson, formatResponse, forStream, useColor } from './output.js';
import { profileCommand } from './profile.js';
import { detectProfile, isLoopback, resolveApiKey } from './providers.js';
import { parseSetting, SETTINGS, type Profile } from './settings.js';
import { StreamPrinter } from './stream.js';

interface PromptOptions {
  profile?: string;
  model?: string;
  systemPrompt?: string;
  temperature?: string;
  raw?: boolean;
  stream?: boolean;
  json?: boolean;
  schema?: string;
  tools?: string;
  toolChoice?: string;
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
  let running = true;
  return () => {
    if (!running) return;
    running = false;
    clearInterval(timer);
    err.write('\r\x1b[K');
  };
}

function note(message: string): void {
  const dim = useColor(process.stderr);
  const text = forStream(message, process.stderr);
  process.stderr.write(dim ? `\x1b[2m${text}\x1b[0m\n` : `${text}\n`);
}

/** The chosen profile; before any profile exists, one built from a key found in the environment. */
function pickProfile(name: string | undefined): Profile {
  const config = loadConfig();
  if (configIsExposed()) note(`warning: ${configPath()} is readable by other users; run chmod 600 on it`);
  if (name === undefined && Object.keys(config.profiles).length === 0) {
    const detected = detectProfile();
    if (detected) {
      if (process.stderr.isTTY) {
        note(`(no profile yet: using ${detected.provider.label} with the key from ${detected.found.source}; \`prollm init\` saves one)`);
      }
      return detected.profile;
    }
  }
  return resolveProfile(config, name).profile;
}

interface Output {
  text: string;
  isJson: boolean;
  /** Set when --json was asked for but the reply is not JSON. */
  problem?: string;
}

/** Tool calls win over text; with --json the reply must parse. */
function render(reply: Reply, json: boolean, pretty: boolean): Output {
  if (reply.toolCalls.length > 0) return { text: JSON.stringify(reply.toolCalls, null, 2), isJson: true };
  if (json) {
    const found = extractJson(reply.content, true);
    if (!found) return { text: reply.content.trim(), isJson: false, problem: 'the reply is not valid JSON' };
    return { text: JSON.stringify(found.value, null, pretty ? 2 : undefined), isJson: true };
  }
  return pretty ? formatResponse(reply.content) : { text: reply.content.trim(), isJson: false };
}

async function prompt(words: string[], opts: PromptOptions, stdin: ReadStdin, help: () => void): Promise<void> {
  // Piped input is appended to the prompt: `cat notes.md | prollm summarize this`
  const piped = (await stdin()).trim();
  const question = [words.join(' ').trim(), piped].filter(Boolean).join('\n\n');
  if (!question) return help();

  // Read the files first, so a typo fails before anything is sent.
  const tools = opts.tools === undefined ? undefined : loadTools(opts.tools);
  if (opts.toolChoice !== undefined && !tools) throw new Error('--tool-choice needs --tools');
  const toolChoice = opts.toolChoice === undefined ? undefined : parseToolChoice(opts.toolChoice, tools!);
  const schema = opts.schema === undefined ? undefined : loadSchema(opts.schema);
  const json = Boolean(opts.json) || schema !== undefined;
  // Tool calls and checked JSON are only useful complete.
  if (opts.stream && (json || tools)) throw new Error('--stream cannot be combined with --json, --schema or --tools');
  const temperature =
    opts.temperature === undefined ? undefined : parseSetting(SETTINGS.find((s) => s.key === 'temperature')!, opts.temperature);

  const profile = {
    ...pickProfile(opts.profile),
    ...(opts.model !== undefined && { model: opts.model }),
    ...(opts.systemPrompt !== undefined && { systemPrompt: opts.systemPrompt }),
    ...(opts.temperature !== undefined && { temperature: temperature as number | undefined }),
    ...(opts.raw && { formatJson: false }),
    ...(opts.copy !== undefined && { copy: opts.copy }),
  };
  const apiKey = resolveApiKey(profile)?.key;
  if (apiKey && profile.baseUrl.startsWith('http:') && !isLoopback(profile.baseUrl)) {
    note(`warning: sending the API key unencrypted to ${profile.baseUrl}; use https`);
  }

  const stop = spinner();
  // By default only terminals get a streamed answer; pipes get it complete.
  const streaming = !json && !tools && (opts.stream ?? (profile.stream && Boolean(process.stdout.isTTY)));
  const printer = new StreamPrinter(
    (text) => {
      stop();
      process.stdout.write(text);
    },
    { clean: Boolean(process.stdout.isTTY), holdJson: profile.formatJson },
  );
  let reply: Reply;
  try {
    const onText = streaming ? (text: string) => printer.push(text) : undefined;
    reply = await chatai(profile, question, { apiKey, tools, toolChoice, json, schema, onText });
  } finally {
    stop();
    printer.end();
  }

  // An answer that was already streamed is copied the way it was printed.
  const out = render(reply, json, profile.formatJson && !printer.started);
  if (!printer.started) {
    const shown = forStream(out.text, process.stdout);
    process.stdout.write(`${out.isJson && useColor(process.stdout) ? colorizeJson(shown) : shown}\n`);
  }
  // Text that came along with tool calls goes to stderr, so stdout stays valid JSON.
  if (reply.toolCalls.length > 0 && reply.content.trim()) note(reply.content.trim());
  if (out.problem) {
    note(`prollm: ${out.problem}`);
    process.exitCode = 1;
  }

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
    .option('--temperature <n>', 'override the temperature for this prompt, 0-2')
    .option('--stream', 'show the answer as it is written, even when piped')
    .option('--no-stream', 'wait for the complete answer')
    .option('--raw', 'do not reformat JSON answers')
    .option('-j, --json', 'ask for a JSON reply, and fail if it is not valid JSON')
    .option('--schema <file>', 'ask for JSON matching the JSON Schema in this file (implies --json)')
    .option('-t, --tools <file>', 'offer the functions in this JSON file; tool calls are printed as JSON, not run')
    .option('--tool-choice <choice>', 'auto (default), none, required, or a tool name')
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
        "  $ prollm --json 'List three French cities with their population'\n" +
        "  $ prollm --tools tools.json 'What is the weather in Paris?' | jq '.[0].arguments'\n" +
        '  $ prollm -- profile is a word I want to ask about\n' +
        '  $ prollm init',
    )
    .action((words: string[], opts: PromptOptions) => {
      // A `--` in the middle of a prompt is just part of the prompt.
      const all = words.length > 0 && dash !== -1 ? [...words, '--', ...literal] : [...words, ...literal];
      return prompt(all, opts, stdin, () => program.outputHelp());
    });

  program.addCommand(initCommand());
  program.addCommand(profileCommand());
  await program.parseAsync(args, { from: 'user' });
}
