import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { newProfile, SETTINGS, type Profile } from './settings.js';

export interface Config {
  default?: string;
  profiles: Record<string, Profile>;
}

export function configDir(): string {
  if (process.env.PROLLM_CONFIG_DIR) return process.env.PROLLM_CONFIG_DIR;
  if (process.platform === 'win32') {
    return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'prollm');
  }
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'prollm');
}

export function configPath(): string {
  return join(configDir(), 'config.json');
}

export function loadConfig(): Config {
  let text: string;
  try {
    text = readFileSync(configPath(), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { profiles: {} };
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${configPath()} is not valid JSON; fix or delete it`);
  }
  const { default: defaultName, profiles: saved = {} } = (parsed ?? {}) as { default?: unknown; profiles?: unknown };
  if (!isObject(parsed) || !isObject(saved) || (defaultName !== undefined && typeof defaultName !== 'string')) {
    throw new Error(`${configPath()} is not a prollm config; fix or delete it`);
  }
  const profiles: Record<string, Profile> = {};
  for (const [name, profile] of Object.entries(saved)) {
    // Also keeps out keys like "__proto__" that would change the object itself.
    if (!isValidName(name)) continue;
    profiles[name] = checkProfile(name, profile);
  }
  return { default: defaultName, profiles };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Fills in settings added since the profile was saved, and rejects hand-edited values of the wrong type. */
function checkProfile(name: string, saved: unknown): Profile {
  if (!isObject(saved)) throw new Error(`profile "${name}" in ${configPath()} is not an object`);
  for (const setting of SETTINGS) {
    const value = saved[setting.key];
    const type = setting.kind === 'secret' ? 'string' : setting.kind;
    if (value !== undefined && typeof value !== type) {
      throw new Error(`${setting.label} of profile "${name}" in ${configPath()} must be a ${type}`);
    }
  }
  return { ...newProfile(), ...(saved as Partial<Profile>) };
}

/** True when the config file can be read by other users (it holds API keys). */
export function configIsExposed(): boolean {
  if (process.platform === 'win32') return false;
  try {
    return (statSync(configPath()).mode & 0o077) !== 0;
  } catch {
    return false;
  }
}

/** Writes a file only its owner can read, atomically, creating its directory if needed. */
export function writePrivate(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    // `wx` refuses to follow a symlink or reuse a file someone else created.
    writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/** The file holds API keys. */
export function saveConfig(config: Config): void {
  writePrivate(configPath(), `${JSON.stringify(config, null, 2)}\n`);
}

const isValidName = (name: string) => /^[A-Za-z0-9][\w.-]*$/.test(name);

export function validateName(name: string): string {
  if (!isValidName(name)) {
    throw new Error(`invalid profile name "${name}": use letters, digits, ".", "_" or "-"`);
  }
  return name;
}

/** Resolves a named profile, or the default one when no name is given. */
export function resolveProfile(config: Config, name?: string): { name: string; profile: Profile } {
  const names = Object.keys(config.profiles);
  if (names.length === 0) throw new Error('no profiles yet; set one up with `prollm init`');
  const wanted = name ?? config.default;
  if (!wanted) throw new Error('no default profile; pick one with `prollm profile default <name>`');
  // Own properties only: `-p constructor` must not find Object.prototype.constructor.
  const profile = Object.hasOwn(config.profiles, wanted) ? config.profiles[wanted] : undefined;
  if (!profile) throw new Error(`no profile named "${wanted}" (have: ${names.join(', ')})`);
  return { name: wanted, profile };
}

export function setDefault(config: Config, name: string): void {
  resolveProfile(config, name);
  config.default = name;
}

export function removeProfile(config: Config, name: string): void {
  resolveProfile(config, name);
  delete config.profiles[name];
  if (config.default === name) config.default = Object.keys(config.profiles)[0];
}
