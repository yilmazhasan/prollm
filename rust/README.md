# prollm (Rust)

Prompt OpenAI, Claude and compatible models from your terminal. This is the [`prollm`](https://github.com/yilmazhasan/prollm) command as one
small program: nothing else to install, and it starts in about a millisecond.

It does what the npm version does and uses **the same profiles and saved chats**, so you can switch between them,
even in the middle of a conversation.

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

## Chat

```sh
prollm chat                          # start a conversation
prollm chat Summarize this < notes.md
prollm chat --resume                 # continue the latest one, or --resume <id>
prollm chat ls                       # list saved chats; `prollm chat rm <id>` deletes one, --all deletes all
```

Type `/` for the list of commands: choose with the arrow keys, Enter runs one, Tab fills it in, Esc closes the list.
Ctrl+C stops an answer and keeps what arrived. End a line with `\` to continue on the next one, or paste several
lines. Chats are saved on your computer, readable only by you, until you delete them; `--no-save` turns that off.

## Tools and schemas

```sh
prollm --tools tools.json 'What is the weather in Paris?'   # prints the calls as JSON, never runs them
prollm --schema city.json Describe Paris                    # JSON in the shape of a JSON Schema
```

## Good to know

- Options go before the prompt. After its first word, everything is prompt text.
- In a terminal the answer is shown as it is written; piped output is written when complete, or with `--stream`.
- Keys from `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` are only sent to their own provider.
- Escape sequences in answers are removed when printing to a terminal.
- Copying on Linux needs `wl-copy` (Wayland), or `xclip` or `xsel` (X11).

The [npm version's guide](https://github.com/yilmazhasan/prollm/tree/main/cli#readme) explains profiles, API keys and the file formats in detail.

## Development

```sh
cargo test
cargo clippy --all-targets
PROLLM_CONFIG_DIR=/tmp/prollm-dev cargo run -- init   # keeps your real profiles out of it
```

The tests run the real program against a local fake server, so no API key is needed.
