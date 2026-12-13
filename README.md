# prollm

Prompt AI models from your terminal and your browser, with your own API key.

| Directory                  | What it is                              | Published as |
| -------------------------- | --------------------------------------- | ------------ |
| [`cli/`](cli)              | The `prollm` command (TypeScript)       | [`prollm`](https://www.npmjs.com/package/prollm) on npm |
| [`extension/`](extension)  | Browser extension for Firefox and Chrome | [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/prollm/) |
| [`python/`](python)        | The same idea in Python, without dependencies       | [`prollm`](https://pypi.org/project/prollm/) on PyPI (formerly `prompt-llm`) |
| [`web/`](web)              | Website and playground                  | Vercel |

```sh
npm install -g prollm
prollm init
prollm What is the capital of France?
```

## Releasing

Each part has its own version. Tests run on every push (`.github/workflows/ci.yml`).

- **CLI**: set the version in `cli/package.json` (`npm version <version> --no-git-tag-version`), commit,
  then push the tag `v<version>`.
- **Python**: set `__version__` in `python/src/prollm/__init__.py`, commit, then push the tag
  `python-v<version>`. PyPI must first trust this repository and `publish-python.yml`.
- **Extension**: set the version in `extension/package.json`, run `npm run package` there and upload
  `dist/prollm-firefox.zip` and `dist/prollm-chrome.zip` to the stores.
