# prollm

[![npm](https://img.shields.io/npm/v/prollm)](https://www.npmjs.com/package/prollm)
[![CI](https://github.com/yilmazhasan/prollm/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/yilmazhasan/prollm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/npm/l/prollm)](https://github.com/yilmazhasan/prollm/blob/main/LICENSE)

Prompt AI models from your terminal. Ask one question and get the answer on your clipboard, or have a conversation.

```sh
npm install -g prollm

prollm init                              # once: pick a provider, find or enter an API key
prollm What is the capital of France?
prollm chat                              # a conversation, saved so you can resume it
```

`prollm` is the command with an alias `proai`, both are the same command. Requires Node.js 22.12 or newer.

Already have `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or `PROLLM_API_KEY` exported? Then `prollm` works
right away, even before `prollm init`.

## Setup

```sh
prollm init                                        # asks: provider, API key, model, profile name
prollm init --provider anthropic                   # no questions; uses the provider's defaults
prollm init --provider openai --api-key - < key.txt
prollm init --provider ollama --model qwen3        # local, no key needed
prollm init --provider custom --name lmstudio --base-url http://localhost:1234/v1 --model qwen3
```

Providers: `openai`, `anthropic`, `ollama`, or `custom` for any other OpenAI-compatible server.
`init` shows which keys it can already find, and a key found in the environment is read each time you
prompt, not copied into the config.

### API keys

A profile uses the first key it finds:

1. its own `API_KEY`
2. `$PROLLM_API_KEY`
3. for `api.openai.com`: `$OPENAI_API_KEY`
4. for `api.anthropic.com`: `$ANTHROPIC_API_KEY`, then `ANTHROPIC_API_KEY` in the `env` block of
   Claude Code's `settings.json`, in `$CLAUDE_CONFIG_DIR` or `~/.claude`
   (use another directory with `--claude-dir` or `CLAUDE_DIR`)

Provider keys are only ever sent to their own provider. Servers on `localhost` need no key.

The Claude Code login in `~/.claude/.credentials.json` is not used. It is a Claude subscription login
for Claude Code, not an API key; create one at https://platform.claude.com/settings/keys.

Pass keys as `--api-key -` to read them from stdin; a key typed into the command line stays in your shell
history and is visible to other users in the process list.

## Prompting

```sh
prollm What is the capital of France?        # quotes are optional...
prollm "What is the capital of Germany?"     # quotes are optional...
prollm 'What does "ls -m" do?'               # ...but needed for characters your shell interprets (? * " ' $ > |)
cat notes.md | prollm Summarize this         # piped input is appended to the prompt
prollm -p work Draft a standup update        # one-off: use another profile
prollm -m gpt-4o -s 'Answer in French' Hi    # one-off: override model / system prompt
prollm --temperature 0.2 Name a color        # one-off: override the temperature
prollm --no-copy Hello                       # one-off: skip the clipboard (--copy forces it on)
prollm --no-stream Tell me a story           # one-off: wait for the complete answer
prollm --raw Give me some JSON               # one-off: do not reformat JSON
prollm --json List 3 cities with population  # reply must be JSON; exits 1 if it is not
prollm --schema city.json Describe Paris     # JSON following the JSON Schema in city.json
prollm --tools tools.json Weather in Paris?  # function calling, see below
```

- Each call is a single question and answer; for a conversation, see [Chat](#chat).
- In a terminal the answer is shown as it is written; piped output is written when complete
  (`--stream` streams it too). `--json`, `--schema` and `--tools` always wait for the complete reply.
- The answer is copied to the clipboard.
  Without a desktop session (SSH, CI) it is only printed, with a note.
- If the whole answer is JSON (bare or in a code fence) it is pretty-printed,
  and colored when printed to a terminal.
- Options go before the prompt. After the first word, everything is prompt text.
  To start a prompt with `init`, `profile` or `chat`, put `--` first: `prollm -- init a git repo how?`
- Escape sequences in answers are removed when printing to a terminal, so a reply cannot
  rewrite your screen or clipboard. Piped output is left as is.

## Chat

```sh
prollm chat                          # start a conversation
prollm chat -p work Help me plan     # with another profile and a first message
prollm chat Summarize this < notes.md
prollm chat --resume                 # continue the latest chat
prollm chat --resume 20261213-7b6415 # continue a certain one
prollm chat ls                       # list saved chats
prollm chat rm 20261213-7b6415       # delete one, or all with --all
```

Type `/` to open the list of commands. Keep typing to narrow it, choose with the arrow keys, and press
Enter to run one, Tab to fill it in or Esc to close the list.

| Command | |
| --- | --- |
| `/new` | start over |
| `/model [name]` | show or change the model |
| `/system [text]` | show or change the system prompt; `/system -` removes it |
| `/copy` | copy the last answer |
| `/history` | show the conversation so far |
| `/usage` | tokens used in this session, if the server reports them |
| `/exit` | leave, like Ctrl+D |

- Ctrl+C stops an answer and keeps what arrived. At an empty prompt it leaves.
- End a line with `\` to continue on the next one. Pasted text can have several lines.
- Chats are saved in `conversations/` in the config directory, readable only by you, until you delete them.
  They contain everything you and the model wrote, but no API keys. `--no-save` keeps a chat off the disk.
- Every message sends the conversation again, so long chats cost more. Above `CHAT_LIMIT` characters the oldest
  messages are no longer sent, and prollm says so.

## JSON output

`--json` asks for a JSON reply and checks it: the JSON is printed (pretty, unless `FORMAT_JSON` is off),
or the raw text is printed and `prollm` exits with status 1. `--schema <file>` also describes the shape,
from a JSON Schema or OpenAI's `{ "name", "schema", "strict" }` wrapper.

Both are sent as `response_format` and as an instruction in the system prompt, because not every server
honors `response_format`. Anthropic's ignores it, for example.

## Function calling

`--tools <file>` offers functions to the model. When it calls them, the calls are printed as JSON on stdout
(any text the model sent with them goes to stderr). Otherwise its answer is printed as usual.

```json
[
  {
    "name": "get_weather",
    "description": "Current weather for a city",
    "parameters": { "type": "object", "properties": { "city": { "type": "string" } }, "required": ["city"] }
  }
]
```

```sh
$ prollm --tools tools.json What is the weather in Paris?
[
  {
    "id": "call_abc123",
    "name": "get_weather",
    "arguments": { "city": "Paris" }
  }
]
$ prollm --tools tools.json Weather in Paris? | jq -r '.[0].arguments.city'
Paris
```

The file can hold one tool or a list, in OpenAI's format (`{ "type": "function", "function": {...} }`),
as bare functions like the one above, or in Anthropic's format (`input_schema` instead of `parameters`).
`--tool-choice` is `auto` (the default), `none`, `required` or a tool name. Some models, such as
Claude Opus 5.5, reject anything but `auto`.

prollm never runs the functions: it is single-turn, and running whatever a model asks for would let
anything in the prompt run commands on your machine. Run the calls yourself from the JSON.

## Profiles

A profile holds the settings for a prompt. The first one you create becomes the default.

```sh
prollm profile                     # show the default profile
prollm profile work                # show another one
prollm profile ls                  # list profiles, * marks the default
prollm profile new [name]          # create one with every setting (alias: n); `prollm init` is simpler
prollm profile default work        # change the default
prollm profile set --default work  # same thing
prollm profile path                # show profile path
prollm profile configure [name]    # edit interactively (default profile if no name)
prollm profile configure --system-prompt 'some prompts as text'
prollm profile configure work --model gpt-4o --temperature 0.2 --no-copy
prollm profile rm work
```

`prollm p` is short for `prollm profile`. `new` also takes the setting flags, for scripting:
`prollm profile new work --api-key - --model gpt-4o < key.txt`.

| Setting             | Flag                               | Default                     |
| ------------------- | ---------------------------------- | --------------------------- |
| `API_KEY`           | `--api-key` (`-` reads stdin)      | looked up, see [API keys](#api-keys) |
| `SYSTEM_PROMPT`     | `--system-prompt`                  | none                        |
| `BASE_URL`          | `--base-url`                       | `https://api.openai.com/v1` |
| `MODEL`             | `--model`                          | `gpt-4o-mini`               |
| `TEMPERATURE`       | `--temperature`                    | API default                 |
| `TOP_P`             | `--top-p`                          | API default                 |
| `MAX_TOKENS`        | `--max-tokens`                     | API default                 |
| `TIMEOUT`           | `--timeout` (seconds without data) | 600                         |
| `CHAT_LIMIT`        | `--chat-limit` (characters)        | 400000                      |
| `COPY_TO_CLIPBOARD` | `--copy` / `--no-copy`             | yes                         |
| `STREAM`            | `--stream` / `--no-stream`         | yes, in a terminal          |
| `FORMAT_JSON`       | `--format-json` / `--no-format-json` | yes                       |
| `CLAUDE_DIR`        | `--claude-dir`                     | `$CLAUDE_CONFIG_DIR` or `~/.claude` |

The first three are always asked; the rest after answering `y` to `more?`.

Pass an empty value (`--temperature ''`) to go back to the API default.

`BASE_URL` can point at any server that speaks the OpenAI Chat Completions API
(Azure-compatible gateways, Ollama, LM Studio, ...).

Profiles are stored in `~/.config/prollm/config.json` (`%APPDATA%\prollm` on Windows),
readable only by you since it contains API keys; `prollm` warns if that changes.
Set `PROLLM_CONFIG_DIR` to move it.

## Coming from askoai

`askoai` is now part of `prollm`. If you have no `prollm` profiles yet, its config file works as is:

```sh
mkdir -p ~/.config/prollm
cp -n "$(askoai profile path)" ~/.config/prollm/config.json
npm uninstall -g askoai
```

| askoai                      | prollm                                  |
| --------------------------- | --------------------------------------- |
| `askoai ask profile of ...` | `prollm -- profile of ...`              |
| `-t 0.2`                    | `--temperature 0.2` (`-t` is `--tools`) |
| `--system`                  | `--system-prompt` (`-s` is the same)    |
| `askoai profile show work`  | `prollm profile work`                   |
| options after the prompt    | options go before the prompt            |

`$OPENAI_BASE_URL` is not read; set `BASE_URL` in a profile. `$OPENAI_API_KEY` is only sent to
`api.openai.com`, so a profile for another server needs its own key.

## Development

Contributions are welcome, see [CONTRIBUTING.md](https://github.com/yilmazhasan/prollm/blob/main/CONTRIBUTING.md). In the `cli/` directory of the repository:

```sh
npm install
npm run build       # compile to dist/
npm run check       # typecheck + lint + tests
npm link            # try `prollm` from this checkout
```
