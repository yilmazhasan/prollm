# prollm

[![npm](https://img.shields.io/npm/v/prollm)](https://www.npmjs.com/package/prollm)
[![PyPI](https://img.shields.io/pypi/v/prollm)](https://pypi.org/project/prollm/)
[![crates.io](https://img.shields.io/crates/v/prollm)](https://crates.io/crates/prollm)
[![Firefox](https://img.shields.io/amo/v/prollm?label=firefox)](https://addons.mozilla.org/firefox/addon/prollm/)
[![CI](https://github.com/yilmazhasan/prollm/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/yilmazhasan/prollm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/npm/l/prollm)](https://github.com/yilmazhasan/prollm/blob/main/LICENSE)
[![Sponsor](https://img.shields.io/badge/sponsor-GitHub-c4bdf6)](https://github.com/sponsors/yilmazhasan)

Prompt AI models from your terminal and your browser, with your own API key.

| Directory                  | What it is                              | Published as |
| -------------------------- | --------------------------------------- | ------------ |
| [`cli/`](cli)              | The `prollm` command (TypeScript)       | [`prollm`](https://www.npmjs.com/package/prollm) on npm |
| [`extension/`](extension)  | Browser extension for Firefox and Chrome | [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/prollm/) |
| [`python/`](python)        | The same idea in Python, without dependencies       | [`prollm`](https://pypi.org/project/prollm/) on PyPI (formerly `prompt-llm`) |
| [`rust/`](rust)            | The same command as one small program (Rust) | [`prollm`](https://crates.io/crates/prollm) on crates.io, and [downloads](https://github.com/yilmazhasan/prollm/releases/latest) |
| [`web/`](web)              | Website and playground                  | Vercel |

```sh
npm install -g prollm
prollm init
prollm What is the capital of France?
```

[Website](https://prollm.vercel.app) · [Playground](https://prollm.vercel.app/playground) · [Support](https://prollm.vercel.app/support)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md), or [sponsor the work](https://github.com/sponsors/yilmazhasan).

## Releasing

Each part has its own version. Tests run on every push (`.github/workflows/ci.yml`).

- **CLI**: set the version in `cli/package.json` (`npm version <version> --no-git-tag-version`), commit,
  then push the tag `v<version>`.
- **Python**: set `__version__` in `python/src/prollm/__init__.py`, commit, then push the tag
  `python-v<version>`. PyPI must first trust this repository and `publish-python.yml`.
- **Rust**: set the version in `rust/Cargo.toml`, run `cargo check` there so `Cargo.lock` follows, commit, then push
  the tag `rust-v<version>`. crates.io must first trust this repository and `release-rust.yml`.
- **Extension**: set the version in `extension/package.json`, run `npm run package` there and upload
  `dist/prollm-firefox.zip` and `dist/prollm-chrome.zip` to the stores.
