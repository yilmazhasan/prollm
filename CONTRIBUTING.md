# Contributing

Bug reports, ideas, fixes and translations of the docs are all welcome.

- **Found a bug?** [Open an issue](https://github.com/yilmazhasan/prollm/issues/new) with the version, your system or
  browser, and the exact error. Issues are public, so never include an API key.
- **Want to change something bigger?** Open an issue first, so we can agree on it before you spend time.
  [`cli/ROADMAP.md`](cli/ROADMAP.md) lists what is planned.
- **Want to support the work?** [Sponsor it on GitHub](https://github.com/sponsors/yilmazhasan).

## Making a change

Fork the repository, make a branch, and open a pull request against `main`. Each part has its own tests:

| Part | Needs | Run in that directory |
| --- | --- | --- |
| `cli/` | Node.js 22.12+ | `npm install`, then `npm run check` |
| `extension/` | Node.js 22.12+ | `npm test` |
| `python/` | Python 3.10+ | `PYTHONPATH=src python -m unittest discover -s tests` |
| `rust/` | Rust 1.88+ | `cargo test`, `cargo clippy --all-targets` and `cargo fmt` |
| `web/` | Node.js 22.12+ | `npm test` |

The tests use local fake servers, so you need no API key and nothing is billed. They also run on every pull request.

## What to keep in mind

- **Keys stay put.** A key is only sent to the provider it belongs to, and never logged or printed.
- **Answers are untrusted.** They are cleaned before they reach a terminal, and shown as text in a browser, never as HTML.
- **Few dependencies.** The Python package and the extension have none. The CLI has three.
- Add a test for what you change, and update the README if users will notice it.

By contributing you agree that your work is released under the [MIT license](LICENSE).
