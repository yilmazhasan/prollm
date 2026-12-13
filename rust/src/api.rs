//! Sends a prompt, or a whole conversation, to the Chat Completions endpoint of a server.

use std::io::Read;
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Result, anyhow, bail};
use serde_json::{Map, Value, json};
use ureq::Agent;
use ureq::config::RedirectAuthHeaders;
use url::Url;

use crate::providers::{is_loopback, missing_key_hint, reports_usage};
use crate::settings::{DEFAULT_TIMEOUT, Profile};

#[derive(Default)]
pub struct Request<'a> {
    pub api_key: Option<&'a str>,
    /// The conversation, ending with the new message: `{ "role", "content" }`.
    pub messages: Vec<Value>,
    /// Ask for a reply that is JSON; a schema also describes its shape.
    pub json: bool,
    pub schema: Option<Value>,
    pub tools: Option<Vec<Value>>,
    pub tool_choice: Option<Value>,
    pub stream: bool,
}

#[derive(Default)]
pub struct Reply {
    pub content: String,
    /// `{ "id", "name", "arguments" }`, with the arguments parsed if they are valid JSON.
    pub tool_calls: Vec<Value>,
    /// Tokens in and out, if the server reports them.
    pub usage: Option<(u64, u64)>,
}

pub fn user_message(text: &str) -> Value {
    json!({ "role": "user", "content": text })
}

/// What the thread that talks to the server passes on.
enum Event {
    Head { status: u16, is_stream: bool },
    Data(Vec<u8>),
    End,
    Failed(String),
}

/// How often to look whether the answer should stop.
const POLL: Duration = Duration::from_millis(50);

// Not every server honors `response_format`, so JSON is also asked for in words.
const JSON_ONLY: &str = "Reply with a single valid JSON value only: no prose, no Markdown code fences.";

fn body(profile: &Profile, request: &Request) -> Value {
    let json = request.json || request.schema.is_some();
    let mut system = profile.text("systemPrompt").to_owned();
    if json {
        let mut parts = vec![system, JSON_ONLY.to_owned()];
        if let Some(schema) = &request.schema {
            parts[1] += &format!(" It must conform to this JSON Schema:\n{}", schema["schema"]);
        }
        parts.retain(|part| !part.is_empty());
        system = parts.join("\n\n");
    }
    let mut messages = Vec::new();
    if !system.is_empty() {
        messages.push(json!({ "role": "system", "content": system }));
    }
    messages.extend(request.messages.iter().cloned());

    let mut body = Map::new();
    body.insert("model".into(), json!(profile.text("model")));
    body.insert("messages".into(), json!(messages));
    // Settings that are not set are not sent, so the server's own defaults apply.
    for (key, name) in [("temperature", "temperature"), ("topP", "top_p"), ("maxTokens", "max_completion_tokens")] {
        if let Some(value) = profile.number(key) {
            body.insert(name.into(), value.clone());
        }
    }
    if let Some(tools) = &request.tools {
        body.insert("tools".into(), json!(tools));
    }
    if let Some(choice) = &request.tool_choice {
        body.insert("tool_choice".into(), choice.clone());
    }
    if let Some(schema) = &request.schema {
        body.insert("response_format".into(), json!({ "type": "json_schema", "json_schema": schema }));
    } else if json {
        body.insert("response_format".into(), json!({ "type": "json_object" }));
    }
    if request.stream {
        body.insert("stream".into(), json!(true));
        // Not every server accepts this, so only the ones known to are asked.
        if reports_usage(profile.base_url()) {
            body.insert("stream_options".into(), json!({ "include_usage": true }));
        }
    }
    Value::Object(body)
}

/// Returns the reply. While streaming, `on_text` gets each piece of its text first. Gives up
/// when `stopped` says so; not for use with tools while streaming.
pub fn ask(
    profile: &Profile,
    request: &Request,
    stopped: impl Fn() -> bool,
    mut on_text: impl FnMut(&str),
) -> Result<Reply> {
    let url = format!("{}/chat/completions", profile.base_url());
    // The same parser that decided which key to use decides where it goes.
    let target = Url::parse(&url).map_err(|e| anyhow!("{url} is not a valid URL: {e}"))?.to_string();
    if request.api_key.is_none() && !is_loopback(&url) {
        bail!(missing_key_hint(profile));
    }

    let seconds = profile.number("timeout").and_then(Value::as_f64).unwrap_or(DEFAULT_TIMEOUT);
    let silence = Duration::try_from_secs_f64(seconds).unwrap_or(Duration::MAX);
    let (sender, events) = mpsc::channel();
    let key = request.api_key.map(str::to_owned);
    let payload = body(profile, request).to_string();
    thread::spawn(move || {
        if let Err(message) = exchange(&target, key.as_deref(), &payload, &sender) {
            let _ = sender.send(Event::Failed(message));
        }
    });

    let mut head = None;
    let mut stream = StreamReader::default();
    let mut text = Vec::new();
    let mut last = Instant::now();
    loop {
        let event = events.recv_timeout(POLL);
        if stopped() {
            bail!("stopped");
        }
        // The limit is on silence, not on the length of the whole answer.
        if matches!(event, Err(RecvTimeoutError::Timeout)) && last.elapsed() < silence {
            continue;
        }
        last = Instant::now();
        match event {
            Ok(Event::Head { status, is_stream }) => head = Some((status, is_stream && status < 300)),
            Ok(Event::Data(bytes)) if head.is_some_and(|(_, is_stream)| is_stream) => {
                stream.feed(&bytes, &mut on_text)?;
            }
            Ok(Event::Data(bytes)) => text.extend(bytes),
            Ok(Event::End) => break,
            Ok(Event::Failed(message)) => bail!("could not reach {url}: {message}"),
            Err(RecvTimeoutError::Timeout) => bail!(
                "no response from {url} within {seconds}s (change it with `prollm profile configure --timeout <seconds>`)"
            ),
            Err(RecvTimeoutError::Disconnected) => bail!("could not reach {url}"),
        }
    }

    let (status, is_stream) = head.unwrap_or_default();
    if is_stream {
        return stream.finish(&mut on_text);
    }
    let text = String::from_utf8_lossy(&text);
    let data: Value = serde_json::from_str(&text).unwrap_or_default();
    if !(200..300).contains(&status) {
        let short: String = text.trim().chars().take(300).collect();
        bail!("API error {status}: {}", error_message(&data["error"]).unwrap_or(short));
    }
    let message = &data["choices"][0]["message"];
    let answer = content(&message["content"]);
    let calls = message["tool_calls"].as_array().map(Vec::as_slice).unwrap_or_default();
    let tool_calls: Vec<Value> = calls.iter().filter_map(tool_call).collect();
    if answer.is_empty() && tool_calls.is_empty() {
        if let Some(refusal) = message["refusal"].as_str() {
            bail!("the model refused: {refusal}");
        }
        bail!("unexpected response from {url}: no message content");
    }
    // A server that does not stream: everything is one piece.
    if request.stream && !answer.is_empty() {
        on_text(&answer);
    }
    Ok(Reply { content: answer, tool_calls, usage: usage(&data["usage"]) })
}

fn exchange(url: &str, key: Option<&str>, payload: &str, events: &Sender<Event>) -> Result<(), String> {
    let agent: Agent = Agent::config_builder()
        .http_status_as_error(false)
        .redirect_auth_headers(RedirectAuthHeaders::Never)
        .user_agent(concat!("prollm-rust/", env!("CARGO_PKG_VERSION")))
        .build()
        .into();
    let mut post = agent.post(url).header("content-type", "application/json");
    if let Some(key) = key {
        post = post.header("authorization", format!("Bearer {key}"));
    }
    let response = post.send(payload).map_err(|e| e.to_string())?;
    let kind = response.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or_default();
    let head = Event::Head { status: response.status().as_u16(), is_stream: kind.contains("text/event-stream") };
    let mut reader = response.into_body().into_reader();
    let mut buffer = vec![0; 16 * 1024];
    let mut next = head;
    // Sending fails once nobody is listening any more.
    while events.send(next).is_ok() {
        next = match reader.read(&mut buffer).map_err(|e| e.to_string())? {
            0 => {
                let _ = events.send(Event::End);
                break;
            }
            n => Event::Data(buffer[..n].to_vec()),
        };
    }
    Ok(())
}

fn tool_call(call: &Value) -> Option<Value> {
    let function = &call["function"];
    let name = function["name"].as_str().filter(|name| !name.is_empty())?;
    let arguments = match function["arguments"].as_str().map(str::trim) {
        None | Some("") => json!({}),
        Some(raw) => serde_json::from_str(raw).unwrap_or_else(|_| json!(raw)),
    };
    Some(json!({ "id": call["id"].as_str().unwrap_or_default(), "name": name, "arguments": arguments }))
}

fn usage(usage: &Value) -> Option<(u64, u64)> {
    let count = |name: &str| usage[name].as_u64().unwrap_or_default();
    usage.is_object().then(|| (count("prompt_tokens"), count("completion_tokens")))
}

fn error_message(error: &Value) -> Option<String> {
    let text = error.as_str().or_else(|| error["message"].as_str())?;
    (!text.is_empty()).then(|| text.to_owned())
}

/// The text of a message; some servers send a list of parts.
fn content(value: &Value) -> String {
    match value {
        Value::Array(parts) => parts.iter().filter_map(|part| part["text"].as_str()).collect(),
        _ => value.as_str().unwrap_or_default().to_owned(),
    }
}

/// Puts a streamed answer together from server-sent events.
#[derive(Default)]
struct StreamReader {
    /// The bytes of an unfinished line; characters can be split too.
    line: Vec<u8>,
    answer: String,
    refusal: String,
    finished: bool,
    usage: Option<(u64, u64)>,
}

impl StreamReader {
    fn feed(&mut self, bytes: &[u8], on_text: &mut impl FnMut(&str)) -> Result<()> {
        for &byte in bytes {
            if byte == b'\n' {
                let line = std::mem::take(&mut self.line);
                self.event(&String::from_utf8_lossy(&line), on_text)?;
            } else {
                self.line.push(byte);
            }
        }
        Ok(())
    }

    fn event(&mut self, line: &str, on_text: &mut impl FnMut(&str)) -> Result<()> {
        let Some(data) = line.strip_prefix("data:").map(str::trim) else {
            return Ok(());
        };
        if data == "[DONE]" {
            self.finished = true;
            return Ok(());
        }
        let Ok(event) = serde_json::from_str::<Value>(data) else {
            return Ok(());
        };
        if !event["error"].is_null() {
            let short = || data.chars().take(300).collect();
            bail!("API error: {}", error_message(&event["error"]).unwrap_or_else(short));
        }
        self.usage = usage(&event["usage"]).or(self.usage);
        let choice = &event["choices"][0];
        self.finished |= choice["finish_reason"].is_string();
        self.refusal += choice["delta"]["refusal"].as_str().unwrap_or_default();
        let text = content(&choice["delta"]["content"]);
        if !text.is_empty() {
            on_text(&text);
            self.answer += &text;
        }
        Ok(())
    }

    fn finish(mut self, on_text: &mut impl FnMut(&str)) -> Result<Reply> {
        self.feed(b"\n", on_text)?;
        if self.answer.is_empty() && !self.refusal.is_empty() {
            bail!("the model refused: {}", self.refusal);
        }
        if !self.finished {
            bail!("the connection closed before the answer was complete");
        }
        if self.answer.is_empty() {
            bail!("unexpected response: no message content");
        }
        Ok(Reply { content: self.answer, usage: self.usage, ..Reply::default() })
    }
}
