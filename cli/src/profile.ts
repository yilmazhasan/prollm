import { text as readAll } from 'node:stream/consumers';
import { confirm, input, password } from '@inquirer/prompts';
import { Command, type OptionValues } from 'commander';
import { configPath, loadConfig, removeProfile, resolveProfile, saveConfig, setDefault, validateName } from './config.js';
import { resolveApiKey } from './providers.js';
import { flagName, newProfile, parseSetting, setSetting, SETTINGS, type Profile, type Setting, type SettingValue } from './settings.js';

const print = (line: string) => process.stdout.write(`${line}\n`);

export function maskKey(key: string): string {
  return key.length <= 8 ? '****' : `${key.slice(0, 3)}...${key.slice(-4)}`;
}

/** Where the key will come from when the profile has none of its own. */
export function keyStatus(profile: Profile): string {
  if (profile.apiKey) return maskKey(profile.apiKey);
  const found = resolveApiKey(profile);
  return found ? `(not set, using ${found.source})` : '(not set)';
}

function display(profile: Profile, setting: Setting): string {
  const value = profile[setting.key];
  if (setting.kind === 'secret') return keyStatus(profile);
  if (setting.kind === 'boolean') return value ? 'yes' : 'no';
  if (value === undefined || value === '') return setting.emptyLabel ?? (value === '' ? '(none)' : '(API default)');
  return String(value);
}

function showProfile(name: string, profile: Profile, isDefault: boolean): void {
  print(`${name}${isDefault ? ' (default)' : ''}`);
  const width = Math.max(...SETTINGS.map((s) => s.label.length));
  for (const setting of SETTINGS) {
    print(`  ${setting.label.padEnd(width)}  ${display(profile, setting)}`);
  }
}

export function requireTty(hint = 'pass settings as flags instead (see --help)'): void {
  if (!process.stdin.isTTY) {
    throw new Error(`this needs an interactive terminal; ${hint}`);
  }
}

async function ask(profile: Profile, setting: Setting): Promise<SettingValue> {
  const current = profile[setting.key];
  if (setting.kind === 'secret') {
    const hint = current ? `enter to keep ${maskKey(String(current))}` : 'enter to look it up in the environment';
    const answer = await password({ message: `${setting.label} (${hint})`, mask: true });
    return answer.trim() || current;
  }
  if (setting.kind === 'boolean') {
    return confirm({ message: `${setting.label}?`, default: Boolean(current) });
  }
  const optional = setting.kind === 'number' ? ` (blank for ${setting.emptyLabel ?? 'API default'})` : '';
  const answer = await input({
    message: `${setting.label}${optional}`,
    default: current === undefined || current === '' ? undefined : String(current),
    validate: (value) => {
      try {
        parseSetting(setting, value);
        return true;
      } catch (err) {
        return (err as Error).message;
      }
    },
  });
  return parseSetting(setting, answer);
}

/** Asks the basic settings, then the advanced ones if the user wants more. */
async function askAll(profile: Profile): Promise<void> {
  for (const setting of SETTINGS.filter((s) => !s.advanced)) {
    setSetting(profile, setting, await ask(profile, setting));
  }
  if (!(await confirm({ message: 'more?', default: false }))) return;
  for (const setting of SETTINGS.filter((s) => s.advanced)) {
    setSetting(profile, setting, await ask(profile, setting));
  }
}

function addSettingFlags(command: Command): Command {
  for (const setting of SETTINGS) {
    const flag = flagName(setting);
    if (setting.kind === 'boolean') {
      command.option(`--${flag}`, setting.description);
      command.option(`--no-${flag}`, 'turn that off');
    } else {
      command.option(`--${flag} <value>`, setting.description);
    }
  }
  return command;
}

/**
 * `--api-key -` reads the key from stdin, so it stays out of shell history
 * and the process list: `prollm profile configure --api-key - < key.txt`.
 */
export async function readSecret(raw: string): Promise<string> {
  if (raw !== '-') return raw.trim();
  if (process.stdin.isTTY) return password({ message: 'API key', mask: true });
  return (await readAll(process.stdin)).trim();
}

/** Applies the setting flags that were passed; returns how many there were. */
async function applyFlags(profile: Profile, opts: OptionValues): Promise<number> {
  let count = 0;
  for (const setting of SETTINGS) {
    let raw: unknown = opts[setting.key];
    if (raw === undefined) continue;
    if (setting.kind === 'secret') raw = await readSecret(String(raw));
    setSetting(profile, setting, typeof raw === 'string' ? parseSetting(setting, raw) : Boolean(raw));
    count++;
  }
  return count;
}

async function create(nameArg: string | undefined, opts: OptionValues): Promise<void> {
  const config = loadConfig();
  const profile = newProfile();
  const interactive = (await applyFlags(profile, opts)) === 0;
  const taken = (name: string) => (Object.hasOwn(config.profiles, name) ? `profile "${name}" already exists` : undefined);

  let name = nameArg;
  if (name === undefined) {
    if (!interactive) throw new Error('a profile name is required when passing flags');
    requireTty();
    name = await input({
      message: 'Profile name',
      validate: (value) => {
        try {
          return taken(validateName(value.trim())) ?? true;
        } catch (err) {
          return (err as Error).message;
        }
      },
    });
    name = name.trim();
  }
  validateName(name);
  const clash = taken(name);
  if (clash) throw new Error(clash);

  if (interactive) {
    requireTty();
    await askAll(profile);
  }
  config.profiles[name] = profile;
  const makeDefault =
    !config.default || (interactive && (await confirm({ message: 'Make it the default profile?', default: false })));
  if (makeDefault) config.default = name;
  saveConfig(config);
  print(`Created profile "${name}"${makeDefault ? ' and set it as the default' : ''}.`);
}

async function configure(nameArg: string | undefined, opts: OptionValues): Promise<void> {
  const config = loadConfig();
  const { name, profile } = resolveProfile(config, nameArg);
  if ((await applyFlags(profile, opts)) === 0) {
    requireTty();
    await askAll(profile);
  }
  saveConfig(config);
  print(`Updated profile "${name}".`);
}

function makeDefault(name: string): void {
  const config = loadConfig();
  setDefault(config, name);
  saveConfig(config);
  print(`Default profile is now "${name}".`);
}

export function profileCommand(): Command {
  const profile = new Command('profile')
    .alias('p')
    .description('manage profiles (API key, system prompt, base URL, ...)')
    .argument('[name]', 'profile to show (default: the default profile)')
    .action((nameArg?: string) => {
      const config = loadConfig();
      const { name, profile: found } = resolveProfile(config, nameArg);
      showProfile(name, found, name === config.default);
    });

  profile
    .command('ls')
    .alias('list')
    .description('list profiles')
    .action(() => {
      const config = loadConfig();
      const names = Object.keys(config.profiles);
      if (names.length === 0) {
        print('No profiles yet. Set one up with `prollm init`.');
        return;
      }
      const width = Math.max(...names.map((n) => n.length));
      for (const name of names) {
        const p = config.profiles[name]!;
        print(`${name === config.default ? '*' : ' '} ${name.padEnd(width)}  ${p.model}  ${p.baseUrl}`);
      }
    });

  addSettingFlags(
    profile
      .command('new')
      .alias('n')
      .description('create a profile (asks for the settings unless flags are given)')
      .argument('[name]'),
  ).action(create);

  profile
    .command('default')
    .description('set the default profile')
    .argument('<name>')
    .action(makeDefault);

  profile
    .command('set')
    .description('same as `default`, as a flag')
    .requiredOption('--default <name>', 'set the default profile')
    .action((opts: { default: string }) => makeDefault(opts.default));

  addSettingFlags(
    profile
      .command('configure')
      .alias('config')
      .description('change settings of a profile (asks for each one unless flags are given)')
      .argument('[name]', 'profile to change (default: the default profile)'),
  ).action(configure);

  profile
    .command('rm')
    .description('delete a profile')
    .argument('<name>')
    .action((name: string) => {
      const config = loadConfig();
      const wasDefault = config.default === name;
      removeProfile(config, name);
      saveConfig(config);
      const next = wasDefault && config.default ? ` Default profile is now "${config.default}".` : '';
      print(`Deleted profile "${name}".${next}`);
    });

  profile
    .command('path')
    .description('print the config file location')
    .action(() => console.log(configPath()));

  return profile;
}
