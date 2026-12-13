# prollm

[![PyPI](https://img.shields.io/pypi/v/prollm)](https://pypi.org/project/prollm/)
[![CI](https://github.com/yilmazhasan/prollm/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/yilmazhasan/prollm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/npm/l/prollm)](https://github.com/yilmazhasan/prollm/blob/main/LICENSE)

## Version
### 0.3.0

Prompt LLMs from the command line. **Zero dependencies**: pure Python standard library, about 40 KB installed.
Every provider is included in the base install, so there are no extras to pick.

- 13 providers, including local models via Ollama or any OpenAI-compatible server
- Profiles for API key, model, system prompt and temperature
- Streaming, interactive chat, stdin and file input
- Tool calling, JSON output, raw provider responses, saving results to a file

## Installation

```sh
pipx install prollm      # or: pip install prollm
pip install --editable .     # from a clone
```

Requires Python 3.10+.

## Quick start

```sh
export OPENAI_API_KEY=sk-...                  # or save the key in a profile (below)
prollm "Tell me something funny"          # `ask` is the default command
prollm claude "Explain monads briefly"    # provider shortcut
prollm chat                               # interactive chat with history
```

## Prompting

```sh
prollm Explain monads in one sentence           # quotes are optional
prollm -m gpt-5 -t 0.2 "Name a color"           # per-call overrides
git diff | prollm                               # piped input becomes the prompt
git diff | prollm Write a commit message        # piped input is appended to the prompt
git diff | prollm "Review" - "Be brief."        # '-' puts it somewhere else
prollm "Review this code" -f app.py -f util.py  # attach files
prollm -p work "Hello"                          # use a specific profile
prollm ask "profile of a cat"                   # use `ask` when the prompt starts with a command word
```

| Option | Description |
|---|---|
| `-p, --profile NAME` | profile to use (default: the default profile) |
| `-P, --provider NAME` | provider to use; see `prollm providers` |
| `-m, --model NAME` | model |
| `-s, --system TEXT` | system prompt |
| `-t, --temperature N` | sampling temperature |
| `--max-tokens N` | maximum tokens to generate |
| `-k, --api-key KEY` | API key (a profile or env var is safer, since this ends up in shell history) |
| `-f, --file PATH` | append a text file to the prompt (repeatable) |
| `--tools PATH` | JSON file with tool definitions |
| `-o, --out PATH` | write the output to a file instead of stdout |
| `--json` | output text, tool calls, stop reason and token usage as JSON |
| `--raw` | output the provider's original JSON response |
| `--stream` / `--no-stream` | streaming is on by default when printing text to a terminal |
| `--timeout SECONDS` | request timeout (default: 120) |

Settings are resolved in this order: command line option, then profile, then environment variable, then provider default.

### Output and saving results

```sh
prollm "Hi" --json                 # {"provider", "model", "text", "tool_calls", "stop_reason", "usage"}
prollm "Hi" --raw                  # exactly what the provider returned
prollm "Hi" --out answer.txt       # text
prollm "Hi" --out result.json      # a .json file gets the --json format
prollm "Hi" --out raw.json --raw   # the raw response
```

### Tool calling

Pass a JSON file with tool definitions. The model's tool calls are printed as JSON
(`id`, `name`, `arguments`) so you can run them yourself or pipe them into another program.

```sh
prollm "What's the weather in Paris?" --tools examples/tools.json
# [{"id": "call_abc", "name": "get_weather", "arguments": {"city": "Paris"}}]
```

The file holds a list of tools (or `{"tools": [...]}`). Each tool can be written in plain,
OpenAI or Anthropic format, and is converted for whichever provider you call:

```json
[{"name": "get_weather", "description": "Get the weather", "parameters": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}}]
```

`{"type": "function", "function": {...}}` (OpenAI) and `"input_schema"` (Anthropic) also work.

### Chat

```sh
prollm chat -p work
```

Keeps the conversation history. `/reset` clears it; `/exit` or Ctrl-D quits.

## Profiles

A profile is a small set of settings: `provider`, `model`, `api_key`, `system`, `temperature`
and, optionally, `base_url`. Profiles are stored in `~/.prollm/profiles.json` with `600`
permissions (override the directory with `PROLLM_HOME`).

```sh
prollm profile save work --provider openai --api-key sk-... --model gpt-5-mini
prollm profile save claude --provider anthropic --api-key sk-ant-... --system "Be concise"
prollm profile save work --temperature 0.3      # update one setting
prollm profile save work --unset temperature    # remove a setting
prollm profile use claude                       # make it the default (alias: load)
prollm profile list                             # * marks the default
prollm profile show work                        # API key is masked (--show-secrets)
prollm profile rm work
```

The first profile you save becomes the default. A profile's `api_key`, `model` and `base_url`
are only used with that profile's provider, so a key is never sent to another provider
(`prollm -p work -P groq ...` uses `GROQ_API_KEY`). Keys from environment variables are only sent to
the provider's own server: a profile with a custom `base_url` needs its own `api_key` if the server wants one.

### Local and custom endpoints

```sh
prollm ollama "Hi"                              # Ollama on localhost:11434, no key needed
prollm profile save lmstudio --provider openai --base-url http://localhost:1234/v1 --model qwen3
```

## Providers

| Provider | Shortcut / aliases | API key env var | Default model |
|---|---|---|---|
| OpenAI | `openai` | `OPENAI_API_KEY` | `gpt-5-mini` |
| Anthropic | `anthropic`, `claude` | `ANTHROPIC_API_KEY` | `claude-sonnet-5-5` |
| Google Gemini | `google`, `gemini` | `GOOGLE_API_KEY` | `gemini-2.5-flash` |
| Mistral AI | `mistralai`, `mistral` | `MISTRAL_API_KEY` | `mistral-large-latest` |
| Cohere | `cohere` | `COHERE_API_KEY` | `command-a-03-2025` |
| Groq | `groq` | `GROQ_API_KEY` | `llama-3.3-70b-versatile` |
| DeepSeek | `deepseek` | `DEEPSEEK_API_KEY` | `deepseek-chat` |
| xAI | `xai`, `grok` | `XAI_API_KEY` | `grok-4` |
| OpenRouter | `openrouter` | `OPENROUTER_API_KEY` | `openrouter/auto` |
| Together AI | `together` | `TOGETHER_API_KEY` | `meta-llama/Llama-3.3-70B-Instruct-Turbo` |
| Fireworks AI | `fireworks` | `FIREWORKS_API_KEY` | `accounts/fireworks/models/llama-v3p3-70b-instruct` |
| NVIDIA NIM | `nvidia` | `NVIDIA_API_KEY` | `meta/llama-3.3-70b-instruct` |
| Ollama (local) | `ollama` | none | `llama3.2` |

## Coming from prompt_llm

This package was called `prompt_llm` up to 0.2.0. Run `pip uninstall prompt_llm`, install `prollm` and use the
command `prollm`. Your profiles in `~/.prompt_llm` are found automatically and copied to `~/.prollm` the first
time you change one. `PROMPT_LLM_HOME` is now `PROLLM_HOME`.

The npm package `prollm` installs a command with the same name; whichever comes first on your `PATH` runs.

## Upgrading from 0.2.x

- Environment keys such as `OPENAI_API_KEY` are no longer sent to a custom `base_url`. If your proxy or gateway
  relied on that, save the key: `prollm profile save NAME --api-key ...`.
- Piped input is now appended to the prompt; before, it was ignored unless you added `-`.

## Upgrading from 0.1.x

- `config-*` commands are replaced by `profile` commands. Your old `~/.prompt_llm/config.json`
  is read as the `default` profile and every `<name>.json` as a profile with that name.
  Old files that don't name a provider are treated as OpenAI; add one with `profile save NAME --provider ...`.
- No system prompt is sent unless you set one.
- Shell completion (`--install-completion`) was removed together with the Typer dependency.

## Development

```sh
PYTHONPATH=src python -m unittest discover -s tests
```

## Publish

See [Releasing](https://github.com/yilmazhasan/prollm#releasing) in the repository.
