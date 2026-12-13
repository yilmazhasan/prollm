# Roadmap

`prollm` answers single prompts and has a terminal chat (`prollm chat`, since 0.4.0). Next is `prollm serve`,
a small web page on `localhost`. It reuses the existing profiles, key lookup and saved chats.

Principles that stay:

- No new runtime dependencies unless one clearly pays for itself (`node:http` serves the web UI).
- API keys stay on the machine. The browser never sees them.
- Model output is untrusted. It is escaped in the terminal and in HTML, and tool calls are shown, never run.

## Done

- Conversations: history, owner-only files, a size limit that drops the oldest turns.
- Streaming, with escape sequences cleaned across chunks.
- `prollm chat`: resume, list and delete, slash commands, multi-line input, token counts.

## Chat, still open

- [ ] `--tools` in a chat: keep tool calls and results in the history, handle tool-call deltas that arrive in
      pieces, and let `/result <id> <json>` send a result back by hand. prollm itself never runs tools.
- [ ] Summarize the oldest turns instead of dropping them.
- [ ] Optionally delete chats after a number of days.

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

- Should `prollm serve` be a separate package (`prollm-web`), to keep the CLI install small?
