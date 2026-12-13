import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { manifests } from '../build.mjs';

// What the pages load is what the build put together.
const built = (path) => new URL(`../dist/chrome/src/${path}`, import.meta.url);

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const pages = ['popup', 'prompt', 'settings', 'translate'];

/** An element with just enough behavior for the pages and the Markdown renderer. */
function element(tag = 'div', props = {}) {
  const node = {
    tag, value: '', hidden: false, className: '', classes: [], on: {}, children: [],
    classList: { add: (c) => void node.classes.push(c) },
    addEventListener: (type, fn) => void (node.on[type] = fn),
    append: (...nodes) => void node.children.push(...nodes),
    replaceChildren: (...nodes) => void (node.children = nodes),
    get textContent() { return node.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); },
    set textContent(text) { node.children = [String(text)]; },
    get all() { return node.children.filter((c) => typeof c !== 'string').flatMap((c) => [c, ...c.all]); },
    querySelectorAll: (selector) => node.all.filter((n) => (selector[0] === '.' ? n.className === selector.slice(1) : n.tag === selector)),
    querySelector: (selector) => node.querySelectorAll(selector)[0] ?? null,
  };
  return Object.assign(node, props);
}

// The Markdown renderer runs outside the page's context here, so it finds its document globally.
globalThis.document = { createElement: (tag) => element(tag) };

/** Runs a page's scripts against its real HTML ids. Like a browser, an id that is commented out does not exist. */
function load(page, { stored = {}, query = '', reply = {}, status = 200 } = {}) {
  const html = read(`views/${page}.html`).replace(/<!--[\s\S]*?-->/g, '');
  const elements = Object.fromEntries(
    [...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [
      id,
      element('div', { hidden: new RegExp(`id="${id}"[^>]*\\bhidden\\b`).test(html) }),
    ]),
  );
  const requests = [];
  const copied = [];
  const messages = [];
  const storage = {
    get: async (keys) => Object.fromEntries([keys].flat().filter((k) => k in stored).map((k) => [k, stored[k]])),
    set: async (values) => void Object.assign(stored, values),
    remove: async (key) => void delete stored[key],
  };
  const window = { location: { search: query }, close() {} };
  const context = vm.createContext({
    window, URLSearchParams, console, setTimeout: () => {},
    navigator: { clipboard: { writeText: async (text) => void copied.push(text) } },
    document: { createElement: (tag) => element(tag), getElementById: (id) => elements[id] ?? null, documentElement: { setAttribute() {} }, addEventListener() {} },
    chrome: {
      storage: { local: storage },
      runtime: { sendMessage: (m) => messages.push(m) },
      tabs: { query: async () => [{ id: 1 }] },
      scripting: { executeScript: async () => [{ result: '' }, { result: ' picked text ' }] },
    },
    fetch: async (url, init) => {
      requests.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return { ok: status === 200, status, json: async () => reply };
    },
  });
  for (const [, src] of html.matchAll(/<script src="\.\.\/([^"]+)"/g)) {
    vm.runInContext(read(src), context, {
      filename: src,
      importModuleDynamically: (name) => import(new URL(name, built(src))),
    });
  }
  return { elements, requests, messages, stored, copied };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

test('settings can be saved and are loaded again, including after an upgrade from 1.0', async () => {
  const page = load('settings', { stored: { llmProvider: '', useDefaultLlmProvider: true } });
  await settle();
  assert.equal(page.elements.llmProvider.value, 'mistralai');
  page.elements.llmProvider.value = 'claude';
  page.elements.apikey.value = ' sk-1 ';
  await page.elements['save-settings'].on.click();
  assert.equal(page.stored.apikey, 'sk-1');
  const again = load('settings', { stored: page.stored });
  await settle();
  assert.equal(again.elements.llmProvider.value, 'claude');
});

test('prompting Claude sends valid messages and leaves no selection behind', async () => {
  const stored = { llmProvider: 'claude', apikey: 'sk-1', systemPrompt: 'Be brief.', selectionText: 'some text' };
  const page = load('prompt', { stored, query: '?promptText=Explain', reply: { content: [{ type: 'thinking' }, { type: 'text', text: 'Sure' }] } });
  await settle();
  const [{ url, body }] = page.requests;
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(body.system, 'Be brief.');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'some text' }, { role: 'user', content: 'Explain' }]);
  assert.equal(page.elements['prompt-output'].textContent, 'Sure');
  assert.equal('selectionText' in stored, false);
});

test('a translation is shown as text and empty messages are not sent', async () => {
  const evil = '<img src=x onerror=alert(1)>';
  const page = load('translate', {
    stored: { llmProvider: 'openai', apikey: 'k', targetLanguage: 'tr' }, query: '?promptText=Hi', reply: { choices: [{ message: { content: evil } }] },
  });
  await settle();
  assert.equal(page.elements['translate-output'].textContent, evil);
  assert.match(page.requests[0].body.messages[0].content, /to Turkish/);
  for (const file of ['llm', 'popup', 'prompt', 'settings', 'translate']) assert.doesNotMatch(read(`scripts/${file}.js`), /innerHTML|insertAdjacentHTML/);
});

test('translate uses the selection when nothing is typed, and typed text otherwise', async () => {
  for (const [query, selectionText, expected] of [['?promptText=', 'picked', 'picked'], ['?promptText=typed', 'picked', 'typed'], ['?promptText=', '', undefined]]) {
    const stored = { llmProvider: 'openai', apikey: 'k', selectionText };
    const page = load('translate', { stored, query, reply: { choices: [{ message: { content: 'ok' } }] } });
    await settle();
    assert.equal(page.requests[0]?.body.messages.at(-1).content, expected);
    assert.equal('selectionText' in stored, false);
    if (!expected) assert.match(page.elements['translate-output'].textContent, /Nothing to translate/);
  }
});

test('answers and translations can be copied, errors cannot', async () => {
  for (const page of ['prompt', 'translate']) {
    const options = { stored: { llmProvider: 'openai', apikey: 'k' }, query: '?promptText=Hi' };
    const good = load(page, { ...options, reply: { choices: [{ message: { content: 'line 1\nline 2' } }] } });
    const bad = load(page, { ...options, status: 401, reply: {} });
    assert.equal(good.elements['copy-btn'].hidden, true);
    await settle();
    assert.equal(good.elements['copy-btn'].hidden, false);
    await good.elements['copy-btn'].on.click();
    assert.deepEqual(good.copied, ['line 1\nline 2']);
    assert.equal(good.elements['copy-btn'].textContent, 'Copied');
    assert.equal(bad.elements['copy-btn'].hidden, true);
  }
});

test('answers are shown as Markdown, without HTML from the model', async () => {
  const content = '# Title\n\n**bold** <img src=x onerror=alert(1)>\n\n```sh\nls -l\n```\n\n[ok](https://a.test) [bad](javascript:alert(1)) ![pic](https://b.test/i.png)';
  const page = load('prompt', { stored: { llmProvider: 'openai', apikey: 'k' }, query: '?promptText=Hi', reply: { choices: [{ message: { content } }] } });
  await settle();
  const output = page.elements['prompt-output'];
  assert.deepEqual(output.classes, ['markdown']);
  assert.deepEqual(output.all.map((n) => n.tag), ['h3', 'p', 'strong', 'div', 'pre', 'code', 'button', 'p', 'a', 'span', 'a']);
  assert.ok(output.textContent.includes('<img src=x onerror=alert(1)>'));
  await output.querySelector('button').on.click();
  await page.elements['copy-btn'].on.click();
  assert.deepEqual(page.copied, ['ls -l', content]);
});

test('translations keep their symbols', async () => {
  const content = '# 1 * 2 * 3\n* nota';
  const page = load('translate', { stored: { llmProvider: 'openai', apikey: 'k' }, query: '?promptText=Hi', reply: { choices: [{ message: { content } }] } });
  await settle();
  assert.deepEqual(page.elements['translate-output'].children, [content]);
});

test('problems are shown to the user', async () => {
  const noKey = load('prompt', { query: '?promptText=Hi' });
  const refused = load('prompt', { stored: { llmProvider: 'openai', apikey: 'bad' }, query: '?promptText=Hi', status: 401, reply: { error: { message: 'Wrong key' } } });
  await settle();
  assert.match(noKey.elements['prompt-output'].textContent, /No API key/);
  assert.equal(noKey.requests.length, 0);
  assert.equal(refused.elements['prompt-output'].textContent, 'Error: Wrong key');
  assert.deepEqual(refused.elements['prompt-output'].classes, ['error']);
});

test('the popup passes on the selection from any frame', async () => {
  const page = load('popup');
  await settle();
  assert.equal(page.elements.selectionText.textContent, 'picked text');
  page.elements.promptText.value = 'Explain';
  page.elements['prompt-btn'].on.click();
  assert.deepEqual({ ...page.messages[0] }, { type: 'prompt', selectionText: 'picked text', promptText: 'Explain' });
});

test('every file the manifests and pages name exists in both builds', () => {
  for (const [target, manifest] of Object.entries(manifests)) {
    const dist = (path) => new URL(`../dist/${target}/${path}`, import.meta.url);
    const files = JSON.stringify(manifest).match(/(?:src|assets)\/[^"]+/g);
    for (const file of files) assert.ok(existsSync(dist(file)), `${target}: ${file}`);
    for (const page of pages) {
      for (const [, path] of read(`views/${page}.html`).matchAll(/(?:src|href)="([^"]+)"/g)) {
        assert.ok(existsSync(new URL(path, dist(`src/views/${page}.html`))), `${page}: ${path}`);
      }
    }
  }
});
