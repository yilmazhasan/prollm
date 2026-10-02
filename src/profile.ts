import { confirm, input, password } from '@inquirer/prompts';
import { Command, type OptionValues } from 'commander';
import { configPath, loadConfig, removeProfile, resolveProfile, saveConfig, setDefault, validateName } from './config.js';
import { flagName, newProfile, parseSetting, setSetting, SETTINGS, type Profile, type Setting, type SettingValue } from './settings.js';

const print = (line: string) => process.stdout.write(`${line}\n`);

export function maskKey(key: string): string {
  if (!key) return '(not set, using $PROLLM_API_KEY)';
  return key.length <= 8 ? '****' : `${key.slice(0, 3)}...${key.slice(-4)}`;
}

function display(profile: Profile, setting: Setting): string {
  const value = profile[setting.key];
  if (setting.kind === 'secret') return maskKey(String(value ?? ''));
  if (setting.kind === 'boolean') return value ? 'yes' : 'no';
  if (value === undefined) return '(API default)';
  return value === '' ? '(none)' : String(value);
}

function showProfile(name: string, profile: Profile, isDefault: boolean): void {
  print(`${name}${isDefault ? ' (default)' : ''}`);
  const width = Math.max(...SETTINGS.map((s) => s.label.length));
  for (const setting of SETTINGS) {
    print(`  ${setting.label.padEnd(width)}  ${display(profile, setting)}`);
  }
}

function requireTty(): void {
  if (!process.stdin.isTTY) {
    throw new Error('this needs an interactive terminal; pass settings as flags instead (see --help)');
  }
}

async function ask(profile: Profile, setting: Setting): Promise<SettingValue> {
  const current = profile[setting.key];
  if (setting.kind === 'secret') {
    const hint = current ? `enter to keep ${maskKey(String(current))}` : 'enter to use $PROLLM_API_KEY';
    const answer = await password({ message: `${setting.label} (${hint})`, mask: true });
    return answer.trim() || current;
  }
  if (setting.kind === 'boolean') {
    return confirm({ message: `${setting.label}?`, default: Boolean(current) });
  }
  const optional = setting.kind === 'number' ? ' (blank for API default)' : '';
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

/** Applies the setting flags that were passed; returns how many there were. */
function applyFlags(profile: Profile, opts: OptionValues): number {
  let count = 0;
  for (const setting of SETTINGS) {
    const raw: unknown = opts[setting.key];
    if (raw === undefined) continue;
    setSetting(profile, setting, typeof raw === 'string' ? parseSetting(setting, raw) : Boolean(raw));
    count++;
  }
  return count;
}

async function create(nameArg: string | undefined, opts: OptionValues): Promise<void> {
  const config = loadConfig();
  const profile = newProfile();
  const interactive = applyFlags(profile, opts) === 0;
  const taken = (name: string) => (config.profiles[name] ? `profile "${name}" already exists` : undefined);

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
  if (applyFlags(profile, opts) === 0) {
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
        print('No profiles yet. Create one with `prollm profile new`.');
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
    .description('Print the config file location')
    .action(() => console.log(configPath()));

  return profile;
}
