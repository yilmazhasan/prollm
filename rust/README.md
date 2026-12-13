# prollm (Rust)

Prompt OpenAI, Claude and compatible models from your terminal. This is the [`prollm`](https://github.com/yilmazhasan/prollm) command as one
small program: nothing else to install, and it starts in about a millisecond.

It is new and does less than the npm version, but uses **the same config file**, so you can switch between them.

## Install

```sh
cargo install prollm
```

Or without Rust: download the file for your system from the
[releases](https://github.com/yilmazhasan/prollm/releases), unpack it, and put `prollm` on your `PATH`. On Linux,
for example:

```sh
curl -L https://github.com/yilmazhasan/prollm/releases/latest/download/prollm-linux-x86_64.tar.gz | tar xz
install -m 755 prollm-linux-x86_64/prollm ~/.local/bin/
```

The npm and Python packages install a command with the same name; whichever comes first on your `PATH` runs.
The downloads are not signed by Apple or Microsoft, so macOS and Windows may ask before running one that came
through a browser.

## Use

```sh
prollm init                              # once: pick a provider, find or enter an API key
prollm What is the capital of France?
git diff | prollm Write a commit message
prollm -p work -m gpt-4o 'Draft a reply' # another profile and model
prollm --json 'Two French cities'        # fails if the reply is not JSON
```

## Compared with the npm version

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

The [npm version's guide](https://github.com/yilmazhasan/prollm/tree/main/cli#readme) explains profiles and API keys in detail.

## Development

```sh
cargo test
cargo clippy --all-targets
PROLLM_CONFIG_DIR=/tmp/prollm-dev cargo run -- init   # keeps your real profiles out of it
```

The tests run the real program against a local fake server, so no API key is needed.
