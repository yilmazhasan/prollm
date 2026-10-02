# prollm

In a __single turn__; prompt AI models from your terminal. Text in, text out, copied to your clipboard.

```sh
npm install -g prollm

prollm profile new                       # once: API key, system prompt, base URL
prollm What is the capital of France?
```

`prollm` is the command with an alias `proai`, both are the same command. Requires Node.js 22.12 or newer.

## Prompting

```sh
prollm What is the capital of France?        # quotes are optional...
prollm "What is the capital of Germany?"     # quotes are optional...
prollm 'What does "ls -m" do?'               # ...but needed for characters your shell interprets (? * " ' $ > |)
cat notes.md | prollm Summarize this         # piped input is appended to the prompt
prollm -p work Draft a standup update        # one-off: use another profile
prollm -m gpt-4o -s 'Answer in French' Hi    # one-off: override model / system prompt
prollm --no-copy Hello                       # one-off: skip the clipboard (--copy forces it on)
```

- Each call is a single question and answer; there is no conversation history.
- The answer is printed when it is complete and copied to the clipboard.
  Without a desktop session (SSH, CI) it is only printed, with a note.
- If the whole answer is JSON (bare or in a code fence) it is pretty-printed,
  and colored when printed to a terminal.
- Options go before the prompt. After the first word, everything is prompt text.

## Profiles

A profile holds the settings for a prompt. The first one you create becomes the default.

```sh
prollm profile                     # show the default profile
prollm profile work                # show another one
prollm profile ls                  # list profiles, * marks the default
prollm profile new [name]          # create one interactively (alias: n)
prollm profile default work        # change the default
prollm profile set --default work  # same thing
prollm profile path                # show profile path
prollm profile configure [name]    # edit interactively (default profile if no name)
prollm profile configure --system-prompt 'some prompts as text'
prollm profile configure work --model gpt-4o --temperature 0.2 --no-copy
prollm profile rm work
```

`prollm p` is short for `prollm profile`. `new` also takes the setting flags, for scripting:
`prollm profile new work --api-key sk-... --model gpt-4o`.

| Setting             | Flag                               | Default                     |
| ------------------- | ---------------------------------- | --------------------------- |
| `API_KEY`           | `--api-key`                        | falls back to `$PROLLM_API_KEY` |
| `SYSTEM_PROMPT`     | `--system-prompt`                  | none                        |
| `BASE_URL`          | `--base-url`                       | `https://api.openai.com/v1` |
| `MODEL`             | `--model`                          | `gpt-4o-mini`               |
| `TEMPERATURE`       | `--temperature`                    | API default                 |
| `TOP_P`             | `--top-p`                          | API default                 |
| `MAX_TOKENS`        | `--max-tokens`                     | API default                 |
| `COPY_TO_CLIPBOARD` | `--copy` / `--no-copy`             | yes                         |
| `FORMAT_JSON`       | `--format-json` / `--no-format-json` | yes                       |

The first three are always asked; the rest after answering `y` to `more?`.

Pass an empty value (`--temperature ''`) to go back to the API default.

`BASE_URL` can point at any server that speaks the OpenAI Chat Completions API
(Azure-compatible gateways, Ollama, LM Studio, ...).

Profiles are stored in `~/.config/prollm/config.json` (`%APPDATA%\prollm` on Windows),
readable only by you since it contains API keys. Set `PROLLM_CONFIG_DIR` to move it.

## Development

```sh
npm install
npm run build       # compile to dist/
npm run check       # typecheck + lint + tests
npm link            # try `prollm` from this checkout
```
