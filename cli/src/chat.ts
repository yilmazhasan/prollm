import { Command } from 'commander';
import chatai, { type Usage } from './chatai.js';
import { listConversations, loadConversation, newConversation, recentMessages, removeConversation, saveConversation, savedIds, type Conversation } from './conversation.js';
import { openTerminal } from './lines.js';
import { usage, type SlashCommand } from './menu.js';
import { forStream } from './output.js';
import { DEFAULT_CHAT_LIMIT, parseSetting, SETTINGS, type Profile } from './settings.js';
import { StreamPrinter } from './stream.js';
import { copy, keyFor, note, pickProfile, spinner } from './terminal.js';

/** Resolves to the next message, or undefined to leave. */
export type ReadMessage = () => Promise<string | undefined>;

interface ChatOptions {
  profile?: string;
  model?: string;
  systemPrompt?: string;
  temperature?: string;
  stream?: boolean;
  resume?: string | boolean;
  save?: boolean;
}

const COMMANDS: SlashCommand[] = [
  { name: 'help', description: 'show the commands' },
  { name: 'new', description: 'start over' },
  { name: 'model', args: '[name]', description: 'show or change the model' },
  { name: 'system', args: '[text]', description: 'show or change the system prompt; - removes it' },
  { name: 'copy', description: 'copy the last answer' },
  { name: 'history', description: 'show the conversation so far' },
  { name: 'usage', description: 'tokens used in this session' },
  { name: 'exit', description: 'leave (or Ctrl+D)' },
];
const isCommand = (name: string) => name === 'quit' || COMMANDS.some((c) => c.name === name);

const HELP = `${COMMANDS.map((c) => `${usage(c).padEnd(16)} ${c.description}`).join('\n')}
End a line with \\ to continue on the next one. Ctrl+C stops an answer.
Start a message with // to send it with a single /.`;

const print = (text: string) => process.stdout.write(`${forStream(text, process.stdout)}\n`);

class Chat {
  private readonly used: Usage = { input: 0, output: 0 };
  private usageKnown = false;

  constructor(
    private conversation: Conversation,
    private readonly profile: Profile,
    private readonly apiKey: string | undefined,
    private readonly save: boolean,
  ) {}

  get started(): boolean {
    return this.conversation.messages.length > 0;
  }

  get id(): string {
    return this.conversation.id;
  }

  private store(): void {
    if (this.save && this.started) saveConversation(this.conversation);
  }

  /** Sends one message and prints the answer. A failed message leaves no trace in the history. */
  async send(text: string): Promise<void> {
    const { messages } = this.conversation;
    messages.push({ role: 'user', content: text });
    const recent = recentMessages(messages, this.profile.chatLimit ?? DEFAULT_CHAT_LIMIT);
    if (recent.length < messages.length) {
      note(`(the oldest ${messages.length - recent.length} messages no longer fit and are not sent; see CHAT_LIMIT)`);
    }

    const abort = new AbortController();
    const onInterrupt = () => {
      if (abort.signal.aborted) process.exit(130);
      abort.abort(new Error('stopped'));
    };
    process.on('SIGINT', onInterrupt);
    const stop = spinner();
    const printer = new StreamPrinter(
      (piece) => {
        stop();
        process.stdout.write(piece);
      },
      { clean: Boolean(process.stdout.isTTY), holdJson: false },
    );
    let answer = '';
    let problem: string | undefined;
    const profile = { ...this.profile, model: this.conversation.model, systemPrompt: this.conversation.systemPrompt };
    const onText = (piece: string) => {
      answer += piece;
      printer.push(piece);
    };
    try {
      const reply = await chatai(profile, recent, { apiKey: this.apiKey, signal: abort.signal, onText: profile.stream ? onText : undefined });
      if (!profile.stream) onText(reply.content);
      if (reply.usage) {
        this.usageKnown = true;
        this.used.input += reply.usage.input;
        this.used.output += reply.usage.output;
      }
    } catch (err) {
      problem = abort.signal.aborted ? '(stopped)' : `error: ${(err as Error).message}`;
    } finally {
      stop();
      printer.end();
      process.off('SIGINT', onInterrupt);
    }
    if (problem) note(problem);
    // What arrived before a problem was shown, so it stays part of the conversation.
    if (answer.trim()) messages.push({ role: 'assistant', content: answer });
    else messages.pop();
    this.store();
  }

  /** Runs a slash command. Returns false to leave. */
  async command(name: string, value: string): Promise<boolean> {
    const { conversation } = this;
    switch (name) {
      case 'exit':
      case 'quit':
        return false;
      case 'help':
        note(HELP);
        break;
      case 'new':
        this.conversation = newConversation(conversation);
        note('(new chat)');
        break;
      case 'model':
        if (value) conversation.model = value;
        note(`model: ${conversation.model}`);
        break;
      case 'system':
        if (value) conversation.systemPrompt = value === '-' ? '' : value;
        note(`system prompt: ${conversation.systemPrompt || '(none)'}`);
        break;
      case 'copy': {
        const last = conversation.messages.findLast((m) => m.role === 'assistant');
        if (last) await copy(last.content.trim());
        else note('(nothing to copy yet)');
        break;
      }
      case 'history':
        this.showHistory();
        break;
      case 'usage':
        note(this.usageKnown ? `${this.used.input} tokens in, ${this.used.output} tokens out` : '(no token counts from this server yet)');
        break;
    }
    return true;
  }

  showHistory(): void {
    if (!this.started) note('(no messages yet)');
    for (const { role, content } of this.conversation.messages) {
      if (role === 'user') note(`> ${content}`);
      else print(content.trim());
    }
  }
}

/** Splits `/model gpt-5` into its parts; undefined when the text is a message, such as one starting with a path. */
export function parseCommand(text: string): { name: string; value: string } | undefined {
  const match = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return undefined;
  const name = match[1]!.toLowerCase();
  const value = (match[2] ?? '').trim();
  return isCommand(name) || !value ? { name, value } : undefined;
}

export interface ChatInput {
  /** Words after `--`. */
  literal: string[];
  stdin: () => Promise<string>;
  readMessage?: ReadMessage;
}

async function chat(words: string[], opts: ChatOptions, input: ChatInput): Promise<void> {
  const resumed = opts.resume === undefined ? undefined : opts.resume === true ? listConversations()[0] : loadConversation(String(opts.resume));
  if (opts.resume === true && !resumed) throw new Error('no saved chats yet');

  const profileName = opts.profile ?? resumed?.profile;
  const profile = pickProfile(profileName);
  if (opts.temperature !== undefined) {
    profile.temperature = parseSetting(SETTINGS.find((s) => s.key === 'temperature')!, opts.temperature) as number | undefined;
  }
  if (opts.stream !== undefined) profile.stream = opts.stream;

  const conversation = resumed ?? newConversation({ profile: profileName, model: profile.model, systemPrompt: profile.systemPrompt });
  // Another profile means another server, where the old model name is unlikely to exist.
  if (resumed && opts.profile !== undefined && opts.profile !== resumed.profile) {
    conversation.profile = opts.profile;
    conversation.model = profile.model;
  }
  if (opts.model !== undefined) conversation.model = opts.model;
  if (opts.systemPrompt !== undefined) conversation.systemPrompt = opts.systemPrompt;

  const piped = (await input.stdin()).trim();
  const first = [[...words, ...input.literal].join(' ').trim(), piped].filter(Boolean).join('\n\n');
  const terminal = input.readMessage ? { read: input.readMessage, close: () => {} } : openTerminal(COMMANDS);

  const session = new Chat(conversation, profile, keyFor(profile), opts.save !== false);
  try {
    if (resumed) session.showHistory();
    note(`${conversation.model} · / for commands, Ctrl+D to leave`);
    if (first) {
      note(`> ${first.length > 200 ? `${first.slice(0, 200)}…` : first}`);
      await session.send(first);
    }
    for (;;) {
      const text = await terminal.read();
      if (text === undefined) break;
      if (!text.trim()) continue;
      const command = parseCommand(text);
      if (!command) await session.send(text.replace(/^\s*\/\//, '/'));
      else if (!isCommand(command.name)) note(`unknown command /${command.name}; /help lists them, and //${command.name} sends it as a message`);
      else if (!(await session.command(command.name, command.value))) break;
    }
  } finally {
    terminal.close();
  }
  if (opts.save !== false && session.started) note(`Continue with: prollm chat --resume ${session.id}`);
}

function list(): void {
  const all = listConversations();
  if (all.length === 0) print('No saved chats.');
  for (const { id, updatedAt, model, messages } of all) {
    const title = (messages[0]?.content ?? '').replace(/\s+/g, ' ').slice(0, 60);
    print(`${id}  ${updatedAt.slice(0, 16).replace('T', ' ')}  ${model}  ${title}`);
  }
}

export function chatCommand(input: ChatInput): Command {
  const command = new Command('chat')
    .description('have a conversation; it is saved so you can resume it')
    .argument('[message...]', 'the first message')
    .option('-p, --profile <name>', 'use this profile instead of the default')
    .option('-m, --model <model>', 'use this model')
    .option('-s, --system-prompt <text>', 'use this system prompt')
    .option('--temperature <n>', 'use this temperature, 0-2')
    .option('--no-stream', 'show answers only when complete')
    .option('-r, --resume [id]', 'continue a saved chat (default: the latest)')
    .option('--no-save', 'do not save this chat')
    .enablePositionalOptions()
    .passThroughOptions()
    .helpCommand(false)
    .addHelpText('after', '\nExamples:\n  $ prollm chat\n  $ prollm chat -p work Help me plan a talk\n  $ prollm chat Summarize this < notes.md\n  $ prollm chat --resume\n  $ prollm chat rm --all')
    .action((words: string[], _opts: ChatOptions, self: Command) => {
      // `prollm -p work chat` should do the same as `prollm chat -p work`.
      const { profile, model, systemPrompt, temperature } = self.parent?.opts<ChatOptions>() ?? {};
      const own = self.opts<ChatOptions & { stream: boolean }>();
      const stream = self.getOptionValueSource('stream') === 'cli' ? own.stream : undefined;
      return chat(words, { profile: own.profile ?? profile, model: own.model ?? model, systemPrompt: own.systemPrompt ?? systemPrompt, temperature: own.temperature ?? temperature, stream, resume: own.resume, save: own.save }, input);
    });

  command.command('ls').description('list saved chats').action(list);
  command
    .command('rm')
    .description('delete saved chats')
    .argument('[id...]')
    .option('--all', 'delete every saved chat')
    .action((ids: string[], opts: { all?: boolean }) => {
      if (!opts.all && ids.length === 0) throw new Error('pass the id of a chat, or --all');
      const targets = opts.all ? savedIds() : ids;
      for (const id of targets) removeConversation(id);
      print(`Deleted ${targets.length} chat${targets.length === 1 ? '' : 's'}.`);
    });
  return command;
}
