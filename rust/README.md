# prollm (Rust)

Prompt OpenAI, Claude and compatible models from your terminal. This is the [`prollm`](../cli) command as one
small program: nothing else to install, and it starts in about a millisecond.

It is new and does less than the npm version, but uses **the same config file**, so you can switch between them.

```sh
cargo install --path .       # from this directory; not on crates.io yet

prollm init                              # once: pick a provider, find or enter an API key
prollm What is the capital of France?
git diff | prollm Write a commit message
prollm -p work -m gpt-4o 'Draft a reply' # another profile and model
prollm --json 'Two French cities'        # fails if the reply is not JSON
```

| | npm | Rust |
| --- | --- | --- |
| Single prompts, piped input, streaming | yes | yes |
| Profiles, `init`, key lookup | yes | yes |
| `--json`, formatted JSON, clipboard | yes | yes |
| `--schema`, `--tools` | yes | not yet |
| `prollm chat` | yes | not yet |

- Options go before the prompt. After its first word, everything is prompt text.
- In a terminal the answer is shown as it is written; piped output is written when complete, or with `--stream`.
- Keys from `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` are only sent to their own provider.
- Escape sequences in answers are removed when printing to a terminal.
- Copying on Linux needs `wl-copy` (Wayland), or `xclip` or `xsel` (X11).

The [npm version's guide](../cli/README.md) explains profiles and API keys in detail.

## Development

```sh
cargo test
cargo clippy --all-targets
PROLLM_CONFIG_DIR=/tmp/prollm-dev cargo run -- init   # keeps your real profiles out of it
```

The tests run the real program against a local fake server, so no API key is needed.
