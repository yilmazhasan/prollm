// Turns Markdown into page elements. The parser only splits the text up; every element is created here, from the
// short list below, so nothing in an answer can become HTML, run a script or load an image.
import { lexer } from './vendor/marked.js';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };
const decode = (text) => text.replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_, name) => ENTITIES[name]);

function safeUrl(href) {
  try {
    const url = new URL(href);
    return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined; // relative links in an answer lead nowhere
  }
}

function element(doc, tag, ...children) {
  const node = doc.createElement(tag);
  node.append(...children);
  return node;
}

function link(doc, href, children) {
  const url = safeUrl(href);
  if (!url) return element(doc, 'span', ...children);
  const node = element(doc, 'a', ...children);
  node.href = url;
  node.target = '_blank';
  node.rel = 'noopener noreferrer';
  return node;
}

function table(doc, token) {
  const row = (cells, tag) =>
    element(doc, 'tr', ...cells.map((cell, i) => {
      const node = element(doc, tag, ...nodes(doc, cell.tokens));
      if (['center', 'right'].includes(token.align[i])) node.className = token.align[i];
      return node;
    }));
  const node = element(doc, 'div', element(doc, 'table',
    element(doc, 'thead', row(token.header, 'th')),
    element(doc, 'tbody', ...token.rows.map((cells) => row(cells, 'td')))));
  node.className = 'table';
  return node;
}

function convert(doc, token) {
  const children = () => (token.tokens ? nodes(doc, token.tokens) : [decode(token.text ?? token.raw ?? '')]);
  switch (token.type) {
    case 'space':
    case 'def':
      return [];
    case 'paragraph':
      return [element(doc, 'p', ...children())];
    case 'heading':
      // The page itself uses the first two levels.
      return [element(doc, `h${Math.min(token.depth + 2, 6)}`, ...children())];
    case 'strong':
    case 'em':
    case 'del':
    case 'blockquote':
      return [element(doc, token.type, ...children())];
    case 'codespan':
      return [element(doc, 'code', token.text)];
    case 'code': {
      const pre = element(doc, 'pre', element(doc, 'code', token.text));
      const block = element(doc, 'div', pre);
      block.className = 'code';
      return [block];
    }
    case 'list': {
      const node = element(doc, token.ordered ? 'ol' : 'ul', ...token.items.map((item) => element(doc, 'li', ...nodes(doc, item.tokens))));
      if (token.ordered && token.start !== 1) node.start = token.start;
      return [node];
    }
    case 'checkbox':
      return [token.checked ? '☑ ' : '☐ '];
    case 'table':
      return [table(doc, token)];
    case 'link':
      return [link(doc, token.href, children())];
    case 'image':
      return [link(doc, token.href, [`[image: ${token.text || token.href}]`])];
    case 'br':
    case 'hr':
      return [element(doc, token.type)];
    case 'html':
      return [token.raw];
    default:
      return children();
  }
}

const nodes = (doc, tokens) => tokens.flatMap((token) => convert(doc, token));

/** The page elements for a Markdown text. */
export function renderMarkdown(text, doc = document) {
  try {
    return nodes(doc, lexer(text, { gfm: true, breaks: true }));
  } catch {
    return [element(doc, 'p', text)]; // for example, absurdly deep nesting
  }
}
