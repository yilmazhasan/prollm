# prollm browser extension

Ask OpenAI, Claude or Mistral about the text you select, or translate it, with your own API key.
Firefox (140+) and Chrome (127+) are built from the same source; only the manifest differs (see `build.mjs`). Answers are shown as Markdown by
`../web/public/markdown.js`, which the website uses too; translations are shown as plain text.

```sh
npm test            # builds, then runs the tests; nothing to install
npm run build       # dist/firefox and dist/chrome
npm run package     # the same, plus a zip for each store
```

## Trying it

- **Firefox**: open `about:debugging`, This Firefox, Load Temporary Add-on, and pick `dist/firefox/manifest.json`.
- **Chrome**: open `chrome://extensions`, turn on Developer mode, Load unpacked, and pick `dist/chrome`.

Open Settings in the popup first, to choose a provider and enter an API key. The key is kept in the browser's
extension storage and sent only to that provider, along with your prompt and the selected text.
The selection is read when you open the popup, not while you browse.
