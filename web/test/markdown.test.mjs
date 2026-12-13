import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderMarkdown } from '../public/markdown.js';

// Just enough of a document to see which elements are made.
const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const doc = {
  createElement: (tag) => ({
    tag, children: [],
    append(...nodes) { this.children.push(...nodes); },
    toString() {
      const { tag: name, children, append: _a, toString: _t, ...attributes } = this;
      const list = Object.entries(attributes).map(([key, value]) => ` ${key}="${value}"`).join('');
      return `<${name}${list}>${children.map((c) => (typeof c === 'string' ? escape(c) : c)).join('')}</${name}>`;
    },
  }),
};
const html = (text) => renderMarkdown(text, doc).map((n) => (typeof n === 'string' ? escape(n) : n)).join('');

test('common Markdown becomes elements', () => {
  assert.equal(html('# Title\n\nSome **bold**, *soft* and `a<b`.'), '<h3>Title</h3><p>Some <strong>bold</strong>, <em>soft</em> and <code>a&lt;b</code>.</p>');
  assert.equal(html('3. a\n4. b\n   - c'), '<ol start="3"><li>a</li><li>b<ul><li>c</li></ul></li></ol>');
  assert.equal(html('```js\nif (a < b) {}\n```'), '<div className="code"><pre><code>if (a &lt; b) {}</code></pre></div>');
  assert.match(html('| a | b |\n|---|--:|\n| 1 | 2 |'), /<th>a<\/th><th className="right">b<\/th>.*<td>1<\/td><td className="right">2<\/td>/);
  assert.equal(html('one\ntwo'), '<p>one<br></br>two</p>');
  assert.equal(html('a &amp; b &lt;'), '<p>a &amp; b &lt;</p>');
  assert.match(html('- [x] done'), /☑ /);
});

test('HTML stays text', () => {
  for (const evil of ['<img src=x onerror=alert(1)>', '<script>alert(1)</script>', 'a <b onclick=x>b</b>', '<style>*{}</style>', '<iframe src=x></iframe>']) {
    const tags = [...html(evil).matchAll(/<([a-z0-9]+)/g)].map((m) => m[1]);
    assert.ok(tags.every((tag) => tag === 'p'), `${evil} -> ${html(evil)}`);
    assert.ok(html(evil).includes('&lt;'));
  }
});

test('only web and mail links work, and images are never loaded', () => {
  assert.match(html('[a](https://example.com)'), /<a href="https:\/\/example.com\/" target="_blank" rel="noopener noreferrer">a<\/a>/);
  for (const href of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'java&#115;cript:alert(1)', '/playground', '&#x6a;avascript:alert(1)']) {
    assert.doesNotMatch(html(`[a](${href})`), /<a /, href);
  }
  assert.equal(html('![secret](https://evil.test/?q=1)'), '<p><a href="https://evil.test/?q=1" target="_blank" rel="noopener noreferrer">[image: secret]</a></p>');
});

test('unfinished Markdown, as in the middle of an answer, is fine', () => {
  const full = '# T\n\n**b** [l](https://a.test) `c`\n\n```py\nx = 1\n```\n\n| a |\n|---|\n| 1 |\n';
  for (let i = 0; i <= full.length; i++) html(full.slice(0, i));
  assert.match(html('```py\nx = 1'), /<pre><code>x = 1<\/code><\/pre>/);
  html('>'.repeat(20000));
});
