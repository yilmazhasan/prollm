// Builds dist/firefox and dist/chrome: the same source with a different manifest.
// The Markdown renderer is shared with the website and copied from there.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const root = new URL('./', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

const icons = Object.fromEntries([16, 32, 48, 96, 128].map((size) => [size, `assets/icon-${size}.png`]));
const hosts = ['https://api.openai.com/*', 'https://api.anthropic.com/*', 'https://api.mistral.ai/*'];
const permissions = ['activeTab', 'contextMenus', 'scripting', 'storage'];
const button = { default_popup: 'src/views/popup.html', default_title: 'prollm', default_icon: icons };
const common = {
  name: 'prollm',
  version,
  description: 'Ask OpenAI, Claude or Mistral about the text you select, with your own API key.',
  icons,
};

export const manifests = {
  firefox: {
    manifest_version: 2,
    ...common,
    permissions: [...permissions, ...hosts],
    background: { scripts: ['src/scripts/background.js'] },
    browser_action: button,
    browser_specific_settings: {
      gecko: {
        // The id of the published add-on. Changing it would create a new add-on and strand current users.
        id: 'prompt-llm-moz-ext@yilmazhasan',
        strict_min_version: '140.0',
        data_collection_permissions: { required: ['none'], optional: [] },
      },
    },
  },
  chrome: {
    manifest_version: 3,
    ...common,
    minimum_chrome_version: '127',
    permissions,
    host_permissions: hosts,
    background: { service_worker: 'src/scripts/background.js' },
    action: button,
  },
};

rmSync(new URL('dist', root), { recursive: true, force: true });
for (const [target, manifest] of Object.entries(manifests)) {
  const out = new URL(`dist/${target}/`, root);
  mkdirSync(out, { recursive: true });
  for (const dir of ['src', 'assets']) cpSync(new URL(dir, root), new URL(dir, out), { recursive: true });
  for (const file of ['markdown.js', 'vendor/marked.js', 'vendor/marked-LICENSE.txt']) {
    cpSync(new URL(`../web/public/${file}`, root), new URL(`src/scripts/${file}`, out));
  }
  writeFileSync(new URL('manifest.json', out), `${JSON.stringify(manifest, null, 2)}\n`);
}
