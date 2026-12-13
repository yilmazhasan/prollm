# Roadmap: a simple chat interface

Today `prollm` is single-turn: one prompt in, one answer out. This plan adds multi-turn chat in two
steps. First comes `prollm chat` in the terminal, then `prollm serve`, a small web page on
`localhost`. Both reuse the existing profiles, key lookup, tools and JSON options.

Principles that stay:

- No new runtime dependencies unless one clearly pays for itself (`node:http` serves the web UI).
- API keys stay on the machine. The browser never sees them.
- Model output is untrusted. It is escaped in the terminal and in HTML, and tool calls are shown, never run.

## 1. Conversation core

The groundwork; nothing user-visible yet.

- [ ] Split `chatai()` so it takes a `messages` array instead of one prompt. Keep the one-prompt
      call as a thin wrapper, so single-turn behavior and its tests don't change.
- [ ] Add a `Conversation` type (`id`, `profile`, `model`, `messages`, `createdAt`, `updatedAt`) in `src/conversation.ts`.
- [ ] Keep assistant `tool_calls` and `tool` result messages in the history, so tools work across turns.
- [ ] Save conversations as JSON in `<config dir>/conversations/<id>.json`. Use owner-only access
      (`0700` dir, `0600` files) and the same atomic `wx` write as `saveConfig`.
- [ ] Context limit: drop or summarize the oldest turns past a configurable size, and say so.
- [ ] Tests: build history, save and reload it, check permissions, trim it.

## 2. Streaming

Long answers need to appear as they are written, both in chat and in the browser.

- [x] Send `stream: true` and parse the server-sent events from `/chat/completions`.
- [ ] Handle tool-call deltas that arrive in pieces (`--tools` replies are not streamed yet).
- [x] Use streaming in one-shot mode too when stdout is a terminal (`--no-stream` turns it off).
      Piped and `--json` output stays buffered, so it remains valid JSON.
- [x] Clean escape sequences per chunk, without splitting a sequence across chunk boundaries.
- [ ] Ctrl+C stops the current answer and keeps what has arrived. A second Ctrl+C quits.
- [x] Tests: a fake streaming server, split UTF-8 and escape sequences, a dropped stream.

## 3. `prollm chat` (terminal)

- [ ] `prollm chat [-p profile] [-m model] [-s system] [--tools file]` opens an interactive session.
      Piped input becomes the first message.
- [ ] Slash commands: `/new`, `/model <name>`, `/system <text>`, `/copy` (last answer),
      `/save`, `/history`, `/exit`.
- [ ] `prollm chat --resume [id]` continues a saved conversation; `prollm chat ls` and `prollm chat rm <id>`.
- [ ] Multi-line input (paste detection, or a trailing `\` to continue).
- [ ] Tool calls are printed as JSON. `/result <id> <json>` lets the user send a result back by hand,
      which keeps "never run tools" true while still allowing manual multi-step use.
- [ ] Per-session token usage from `usage` in the response, shown with `/usage`.

## 4. `prollm serve` (local web UI)

A single page served by `prollm`, for people who prefer a browser.

- [ ] `prollm serve [--port 4317] [--open]` starts a `node:http` server that serves one static HTML,
      CSS and JS bundle shipped in `dist/` (no build step and no framework at first).
- [ ] JSON API on the same server:
      `GET /api/profiles` (names and models only, never keys),
      `GET/POST/DELETE /api/conversations`,
      `POST /api/conversations/:id/messages` (streams the answer back as server-sent events).
- [ ] UI: conversation list, message view, profile and model picker, stop button,
      copy-message button, Markdown with code blocks, tool calls shown as JSON cards.

### Security for the web UI (required before release)

- [ ] Listen on `127.0.0.1` only. Binding elsewhere needs `--host` plus a warning.
- [ ] Print a random token at startup (in the URL, like Jupyter). The token is required on every API call.
- [ ] Check the `Host` header against `localhost` and `127.0.0.1`, to block DNS rebinding.
- [ ] Check `Origin` on state-changing requests. No CORS headers.
- [ ] Strict Content-Security-Policy (`default-src 'self'`, no inline scripts), `X-Content-Type-Options: nosniff`,
      `Referrer-Policy: no-referrer`.
- [ ] Render model output as text, or as Markdown through a whitelist sanitizer. Never use raw `innerHTML`.
      Links get `rel="noopener noreferrer"`, and remote images aren't loaded by default, so a reply
      can't leak data through image URLs.
- [ ] Limit request body size. Conversation ids are random and validated, so they can't be used as paths.
- [ ] Tests for each of the above: wrong host, missing token, cross-origin POST, oversized body, `../` ids.

## 5. Later, maybe

- [ ] Attach files (`--file`, or drag and drop in the web UI): text inline, images as `image_url` parts.
- [ ] Export a conversation to Markdown.
- [ ] Optional tool execution with an explicit allowlist in the tools file (command, fixed arguments,
      a confirmation prompt every time). It would need its own threat model before it is built.
- [ ] Search across saved conversations.
- [ ] Per-profile default for `--json` and `--tools`.

## Open questions

- Should conversations be per profile, or allowed to switch profile mid-conversation? Switching
  providers mid-history can break tool-call ids and thinking content.
- Keep history forever, or expire it after N days by default?
- Should `prollm serve` be a separate package (`prollm-web`), to keep the CLI install small?
