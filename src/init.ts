import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { confirm, input, password, select } from '@inquirer/prompts';
import { Command } from 'commander';
import { configPath, loadConfig, saveConfig, validateName } from './config.js';
import { claudeDir, findProvider, isLoopback, presetProfile, PROVIDERS, resolveApiKey, type Provider } from './providers.js';
import { readSecret, requireTty } from './profile.js';
import { newProfile, parseSetting, SETTINGS, type Profile } from './settings.js';

interface InitOptions {
  provider?: string;
  name?: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  claudeDir?: string;
  force?: boolean;
}

const print = (line: string) => process.stdout.write(`${line}\n`);
const setting = (key: keyof Profile) => SETTINGS.find((s) => s.key === key)!;

function validator(check: (value: string) => unknown): (value: string) => true | string {
  return (value) => {
    try {
      check(value);
      return true;
    } catch (err) {
      return (err as Error).message;
    }
  };
}

async function chooseProvider(): Promise<Provider | undefined> {
  const choices = PROVIDERS.map((provider) => {
    const found = resolveApiKey(presetProfile(provider));
    const status = found ? `key found in ${found.source}` : provider.keyEnv ? 'no key found yet' : 'no key needed';
    return { value: provider.id, name: `${provider.label}  (${status})`, found };
  });
  const id = await select({
    message: 'Provider',
    choices: [
      ...choices.map(({ value, name }) => ({ value, name })),
      { value: 'custom', name: 'Other OpenAI-compatible server' },
    ],
    default: choices.find((c) => c.found)?.value,
  });
  return findProvider(id);
}

/** Asks for a key only when none can be found, and never copies a found one into the config. */
async function askKey(profile: Profile, provider: Provider | undefined): Promise<void> {
  const found = resolveApiKey(profile);
  if (found) {
    print(`Using the API key from ${found.source}. It is read when you prompt, not copied into the config.`);
    return;
  }
  if (isLoopback(profile.baseUrl)) return;
  const envHint = provider?.keyEnv ? `$${provider.keyEnv}` : '$PROLLM_API_KEY';
  profile.apiKey = (await password({ message: `API key (enter to set ${envHint} later)`, mask: true })).trim();
  if (profile.apiKey || provider?.id !== 'anthropic') return;

  const dir = claudeDir(profile);
  if (existsSync(join(dir, '.credentials.json'))) {
    print(
      `Note: ${dir} has a Claude Code login. prollm cannot use that subscription login;\n` +
        'it needs an API key from https://platform.claude.com/settings/keys.',
    );
  }
  profile.claudeDir = (
    await input({ message: 'Claude config directory with ANTHROPIC_API_KEY in settings.json (enter for the default)' })
  ).trim();
  if (!resolveApiKey(profile)) print('No key found there yet; export ANTHROPIC_API_KEY before prompting.');
}

function freeName(base: string, taken: (name: string) => boolean): string {
  if (!taken(base)) return base;
  for (let i = 2; ; i++) if (!taken(`${base}-${i}`)) return `${base}-${i}`;
}

async function init(opts: InitOptions): Promise<void> {
  const config = loadConfig();
  const interactive = opts.provider === undefined;
  if (interactive) requireTty('pass --provider to skip the questions (see `prollm init --help`)');

  let provider: Provider | undefined;
  if (interactive) provider = await chooseProvider();
  else if (opts.provider !== 'custom') {
    provider = findProvider(opts.provider!);
    if (!provider) {
      throw new Error(`unknown provider "${opts.provider}" (have: ${[...PROVIDERS.map((p) => p.id), 'custom'].join(', ')})`);
    }
  }

  const profile = provider ? presetProfile(provider) : newProfile();
  if (opts.claudeDir !== undefined) profile.claudeDir = opts.claudeDir.trim();
  if (opts.baseUrl !== undefined) profile.baseUrl = parseSetting(setting('baseUrl'), opts.baseUrl) as string;
  else if (!provider) {
    if (!interactive) throw new Error('--provider custom needs --base-url');
    const answer = await input({ message: 'Base URL', validate: validator((v) => parseSetting(setting('baseUrl'), v)) });
    profile.baseUrl = parseSetting(setting('baseUrl'), answer) as string;
  }

  if (opts.apiKey !== undefined) profile.apiKey = await readSecret(opts.apiKey);
  else if (interactive) await askKey(profile, provider);

  if (opts.model !== undefined) profile.model = parseSetting(setting('model'), opts.model) as string;
  else if (!provider && !interactive) throw new Error('--provider custom needs --model');
  else if (interactive) {
    const answer = await input({ message: 'Model', default: profile.model, validate: validator((v) => parseSetting(setting('model'), v)) });
    profile.model = answer.trim();
  }

  const taken = (name: string) => Object.hasOwn(config.profiles, name);
  let name = opts.name ?? provider?.id ?? 'custom';
  if (interactive && opts.name === undefined) {
    name = (
      await input({
        message: 'Profile name',
        default: freeName(name, taken),
        validate: validator((v) => {
          validateName(v.trim());
          if (taken(v.trim()) && !opts.force) throw new Error(`profile "${v.trim()}" already exists`);
        }),
      })
    ).trim();
  }
  validateName(name);
  if (taken(name) && !opts.force) throw new Error(`profile "${name}" already exists (pass --force to replace it)`);

  config.profiles[name] = profile;
  const makeDefault =
    !config.default ||
    config.default === name ||
    (interactive && (await confirm({ message: `Make "${name}" the default profile?`, default: true })));
  if (makeDefault) config.default = name;
  saveConfig(config);

  print(`Saved profile "${name}"${makeDefault ? ' as the default' : ''} to ${configPath()}.`);
  if (!resolveApiKey(profile) && !isLoopback(profile.baseUrl)) {
    print('It has no API key yet: add one with `prollm profile configure --api-key -`.');
  }
  print(`Try it: prollm ${makeDefault ? '' : `-p ${name} `}Say hello`);
}

export function initCommand(): Command {
  const ids = [...PROVIDERS.map((p) => p.id), 'custom'].join(', ');
  return new Command('init')
    .description('set up a profile: pick a provider, find or enter an API key')
    .option('--provider <id>', `skip the questions and use this provider: ${ids}`)
    .option('--name <name>', 'profile name (default: the provider id)')
    .option('--api-key <key>', 'API key, or - to read it from stdin (default: found in the environment at run time)')
    .option('--base-url <url>', 'API base URL (needed for custom)')
    .option('--model <model>', "model name (default: the provider's)")
    .option('--claude-dir <path>', 'Claude config dir whose settings.json has ANTHROPIC_API_KEY (default: ~/.claude)')
    .option('--force', 'replace a profile with the same name')
    .addHelpText(
      'after',
      '\nExamples:\n' +
        '  $ prollm init\n' +
        '  $ prollm init --provider anthropic\n' +
        '  $ prollm init --provider openai --api-key - < key.txt\n' +
        '  $ prollm init --provider custom --name lmstudio --base-url http://localhost:1234/v1 --model qwen3',
    )
    .action(init);
}
