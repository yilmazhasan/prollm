import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { newProfile, type Profile } from './settings.js';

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
  let parsed: Partial<Config>;
  try {
    parsed = JSON.parse(text) as Partial<Config>;
  } catch {
    throw new Error(`${configPath()} is not valid JSON; fix or delete it`);
  }
  const profiles: Record<string, Profile> = {};
  for (const [name, profile] of Object.entries(parsed.profiles ?? {})) {
    profiles[name] = { ...newProfile(), ...profile };
  }
  return { default: parsed.default, profiles };
}

/** The file holds API keys, so it is written owner-only, and atomically. */
export function saveConfig(config: Config): void {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  const tmp = `${configPath()}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, configPath());
}

export function validateName(name: string): string {
  if (!/^[A-Za-z0-9][\w.-]*$/.test(name)) {
    throw new Error(`invalid profile name "${name}": use letters, digits, ".", "_" or "-"`);
  }
  return name;
}

/** Resolves a named profile, or the default one when no name is given. */
export function resolveProfile(config: Config, name?: string): { name: string; profile: Profile } {
  const names = Object.keys(config.profiles);
  if (names.length === 0) throw new Error('no profiles yet; create one with `prollm profile new`');
  const wanted = name ?? config.default;
  if (!wanted) throw new Error('no default profile; pick one with `prollm profile default <name>`');
  const profile = config.profiles[wanted];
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
