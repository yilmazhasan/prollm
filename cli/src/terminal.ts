import clipboard from 'clipboardy';
import { configIsExposed, configPath, loadConfig, resolveProfile } from './config.js';
import { forStream, useColor } from './output.js';
import { detectProfile, isLoopback, resolveApiKey } from './providers.js';
import type { Profile } from './settings.js';

export function spinner(): () => void {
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

export function note(message: string): void {
  const dim = useColor(process.stderr);
  const text = forStream(message, process.stderr);
  process.stderr.write(dim ? `\x1b[2m${text}\x1b[0m\n` : `${text}\n`);
}

/** The chosen profile; before any profile exists, one built from a key found in the environment. */
export function pickProfile(name: string | undefined): Profile {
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

/** Finds the key for a request, and warns before it is sent unencrypted. */
export function keyFor(profile: Profile): string | undefined {
  const apiKey = resolveApiKey(profile)?.key;
  if (apiKey && profile.baseUrl.startsWith('http:') && !isLoopback(profile.baseUrl)) {
    note(`warning: sending the API key unencrypted to ${profile.baseUrl}; use https`);
  }
  return apiKey;
}

export async function copy(text: string): Promise<void> {
  try {
    await clipboard.write(text);
    if (process.stderr.isTTY) note('(copied to clipboard)');
  } catch (err) {
    note(`(not copied to clipboard: ${(err as Error).message.split('\n')[0]})`);
  }
}
