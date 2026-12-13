//! `prollm chat`: a conversation that is saved and can be resumed, also by the npm version.

use std::io::{self, IsTerminal};

use anyhow::{Result, bail};
use clap::ArgMatches;
use serde_json::{Value, json};

use crate::api::{Request, ask};
use crate::cli::{key_for, pick_profile};
use crate::conversation::{self, Conversation, recent};
use crate::interrupt::{Answering, stopped};
use crate::keyboard::{Keyboard, SlashCommand};
use crate::output::{Printer, clean};
use crate::settings::{DEFAULT_CHAT_LIMIT, Profile, setting};
use crate::terminal::{Spinner, copy, note, piped_input, print};

#[rustfmt::skip]
static COMMANDS: &[SlashCommand] = &[
    SlashCommand { name: "help", args: "", description: "show the commands" },
    SlashCommand { name: "new", args: "", description: "start over" },
    SlashCommand { name: "model", args: "[name]", description: "show or change the model" },
    SlashCommand { name: "system", args: "[text]", description: "show or change the system prompt; - removes it" },
    SlashCommand { name: "copy", args: "", description: "copy the last answer" },
    SlashCommand { name: "history", args: "", description: "show the conversation so far" },
    SlashCommand { name: "usage", args: "", description: "tokens used in this session" },
    SlashCommand { name: "exit", args: "", description: "leave (or Ctrl+D)" },
];

fn is_command(name: &str) -> bool {
    name == "quit" || COMMANDS.iter().any(|c| c.name == name)
}

/// Splits `/model gpt-5` into its parts; `None` for a message, such as one that starts with a path.
fn parse_command(text: &str) -> Option<(String, String)> {
    let rest = text.trim().strip_prefix('/')?;
    let (name, value) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    let (name, value) = (name.to_lowercase(), value.trim().to_owned());
    (is_command(&name) || value.is_empty()).then_some((name, value))
}

fn say(text: &str) {
    let text = if io::stdout().is_terminal() { clean(text) } else { text.to_owned() };
    print(&format!("{text}\n"));
}

#[derive(Default)]
pub struct Options {
    pub profile: Option<String>,
    pub model: Option<String>,
    pub system: Option<String>,
    pub temperature: Option<String>,
    pub no_stream: bool,
    /// `Some(None)` is the latest chat.
    pub resume: Option<Option<String>>,
    pub no_save: bool,
    /// The first message.
    pub first: String,
}

struct Chat {
    conversation: Conversation,
    profile: Profile,
    key: Option<String>,
    save: bool,
    usage: Option<(u64, u64)>,
}

impl Chat {
    /// Sends a message and prints the answer. A message that fails leaves no trace.
    fn send(&mut self, text: &str) -> Result<()> {
        let mut messages = self.conversation.messages().to_vec();
        messages.push(json!({ "role": "user", "content": text }));
        let limit = self.profile.number("chatLimit").and_then(Value::as_f64).map_or(DEFAULT_CHAT_LIMIT, |n| n as usize);
        let sent = recent(&messages, limit);
        if sent.len() < messages.len() {
            let left_out = messages.len() - sent.len();
            note(&format!("(the oldest {left_out} messages no longer fit and are not sent; see CHAT_LIMIT)"));
        }
        self.profile.set("model", Some(json!(self.conversation.text("model"))));
        self.profile.set("systemPrompt", Some(json!(self.conversation.text("systemPrompt"))));
        let stream = self.profile.flag("stream");
        let request = Request { api_key: self.key.as_deref(), messages: sent.to_vec(), stream, ..Request::default() };

        let answering = Answering::start();
        let mut spinner = Spinner::start();
        let mut printer = Printer::new(
            |piece: &str| {
                spinner.stop();
                print(piece);
            },
            io::stdout().is_terminal(),
            false,
        );
        let mut answer = String::new();
        let result = ask(&self.profile, &request, stopped, |piece| {
            answer += piece;
            printer.push(piece);
        });
        if let Ok(reply) = &result
            && !stream
        {
            answer.clone_from(&reply.content);
            printer.push(&answer);
        }
        printer.end();
        spinner.stop();
        let was_stopped = stopped();
        drop(answering);

        match result {
            Ok(reply) => {
                if let Some((input, output)) = reply.usage {
                    let (old_input, old_output) = self.usage.unwrap_or_default();
                    self.usage = Some((old_input + input, old_output + output));
                }
            }
            Err(_) if was_stopped => note("(stopped)"),
            Err(e) => note(&format!("error: {e:#}")),
        }
        // What arrived before a problem was shown, so it stays part of the conversation.
        if !answer.trim().is_empty() {
            self.conversation.push("user", text);
            self.conversation.push("assistant", &answer);
            if self.save {
                self.conversation.save()?;
            }
        }
        Ok(())
    }

    /// Runs a slash command. Returns false to leave.
    fn command(&mut self, name: &str, value: &str) -> bool {
        let shown = |text: &str| if text.is_empty() { "(none)".to_owned() } else { text.to_owned() };
        match name {
            "exit" | "quit" => return false,
            "help" => {
                for command in COMMANDS {
                    note(&format!("{:16} {}", command.usage(), command.description));
                }
                note("End a line with \\ to continue on the next one. Ctrl+C stops an answer.");
                note("Start a message with // to send it with a single /.");
            }
            "new" => {
                let old = &self.conversation;
                self.conversation = Conversation::new(old.profile(), old.text("model"), old.text("systemPrompt"));
                note("(new chat)");
            }
            "model" => {
                if !value.is_empty() {
                    self.conversation.set("model", value);
                }
                note(&format!("model: {}", self.conversation.text("model")));
            }
            "system" => {
                if !value.is_empty() {
                    self.conversation.set("systemPrompt", if value == "-" { "" } else { value });
                }
                note(&format!("system prompt: {}", shown(self.conversation.text("systemPrompt"))));
            }
            "copy" => match self.conversation.messages().iter().rfind(|m| m["role"] == "assistant") {
                Some(last) => copy(last["content"].as_str().unwrap_or_default().trim()),
                None => note("(nothing to copy yet)"),
            },
            "history" => self.show(),
            "usage" => match self.usage {
                Some((input, output)) => note(&format!("{input} tokens in, {output} tokens out")),
                None => note("(no token counts from this server yet)"),
            },
            _ => note(&format!("unknown command /{name}; /help lists them, and //{name} sends it as a message")),
        }
        true
    }

    fn show(&self) {
        if self.conversation.messages().is_empty() {
            note("(no messages yet)");
        }
        for message in self.conversation.messages() {
            let text = message["content"].as_str().unwrap_or_default();
            if message["role"] == "user" { note(&format!("> {text}")) } else { say(text.trim()) }
        }
    }
}

/// Has the conversation. `read` gives the next message, or `None` to leave.
pub fn converse(options: &Options, read: &mut dyn FnMut() -> Result<Option<String>>) -> Result<()> {
    let resumed = match &options.resume {
        None => None,
        Some(Some(id)) => Some(Conversation::load(id)?),
        Some(None) => match conversation::list()?.into_iter().next() {
            Some(latest) => Some(latest),
            None => bail!("no saved chats yet"),
        },
    };
    let name = options.profile.as_deref().or(resumed.as_ref().and_then(Conversation::profile)).map(str::to_owned);
    let mut profile = pick_profile(name.as_deref())?;
    if let Some(raw) = &options.temperature {
        profile.set("temperature", setting("temperature").parse(raw)?);
    }
    if options.no_stream {
        profile.set("stream", Some(json!(false)));
    }

    let is_resumed = resumed.is_some();
    let mut conversation = match resumed {
        None => Conversation::new(name.as_deref(), profile.text("model"), profile.text("systemPrompt")),
        Some(mut old) => {
            // Another profile means another server, where the old model is unlikely to exist.
            if let Some(name) = options.profile.as_deref().filter(|name| old.profile() != Some(name)) {
                old.set("profile", name);
                old.set("model", profile.text("model"));
            }
            old
        }
    };
    for (value, name) in [(&options.model, "model"), (&options.system, "systemPrompt")] {
        if let Some(value) = value {
            conversation.set(name, value);
        }
    }

    let key = key_for(&profile);
    let mut chat = Chat { conversation, profile, key, save: !options.no_save, usage: None };
    if is_resumed {
        chat.show();
    }
    note(&format!("{} · / for commands, Ctrl+D to leave", chat.conversation.text("model")));
    if !options.first.is_empty() {
        let short: String = options.first.chars().take(200).collect();
        note(&format!("> {short}{}", if short.len() < options.first.len() { "…" } else { "" }));
        chat.send(&options.first)?;
    }
    while let Some(text) = read()? {
        if text.trim().is_empty() {
            continue;
        }
        match parse_command(&text) {
            Some((name, value)) if !chat.command(&name, &value) => break,
            Some(_) => {}
            None if text.trim_start().starts_with("//") => chat.send(&text.trim_start()[1..])?,
            None => chat.send(&text)?,
        }
    }
    if chat.save && !chat.conversation.messages().is_empty() {
        note(&format!("Continue with: prollm chat --resume {}", chat.conversation.text("id")));
    }
    Ok(())
}

/// `outer` has the options before the word `chat`: `prollm -p work chat`.
pub fn run(args: &ArgMatches, outer: &ArgMatches) -> Result<()> {
    match args.subcommand() {
        Some(("ls", _)) => return list(),
        Some(("rm", args)) => return remove(args),
        _ => {}
    }
    let text = |name: &str| args.get_one::<String>(name).or_else(|| outer.get_one(name)).cloned();
    let words: Vec<&str> = args.get_many::<String>("message").unwrap_or_default().map(String::as_str).collect();
    let parts = [words.join(" ").trim().to_owned(), piped_input()?.trim().to_owned()];
    let options = Options {
        profile: text("profile"),
        model: text("model"),
        system: text("system-prompt"),
        temperature: text("temperature"),
        no_stream: args.get_flag("no-stream"),
        resume: args.get_one::<String>("resume").map(|id| Some(id.clone()).filter(|id| !id.is_empty())),
        no_save: args.get_flag("no-save"),
        first: parts.into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join("\n\n"),
    };
    let mut keyboard = Keyboard::open(COMMANDS)?;
    converse(&options, &mut || keyboard.read())
}

fn list() -> Result<()> {
    let all = conversation::list()?;
    if all.is_empty() {
        say("No saved chats.");
    }
    for chat in all {
        let first = chat.messages().first().and_then(|m| m["content"].as_str()).unwrap_or_default();
        let title: String = first.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect();
        let day = chat.text("updatedAt").replace('T', " ").chars().take(16).collect::<String>();
        say(&format!("{}  {day}  {}  {title}", chat.text("id"), chat.text("model")));
    }
    Ok(())
}

fn remove(args: &ArgMatches) -> Result<()> {
    let ids: Vec<String> = if args.get_flag("all") {
        conversation::saved_ids()?
    } else {
        args.get_many::<String>("id").unwrap_or_default().cloned().collect()
    };
    if ids.is_empty() && !args.get_flag("all") {
        bail!("pass the id of a chat, or --all");
    }
    for id in &ids {
        conversation::remove(id)?;
    }
    say(&format!("Deleted {} chat{}.", ids.len(), if ids.len() == 1 { "" } else { "s" }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_commands_have_arguments() {
        let parts = |text: &str| parse_command(text).map(|(name, value)| format!("{name}|{value}"));
        assert_eq!(parts("/model gpt-5").as_deref(), Some("model|gpt-5"));
        assert_eq!(parts(" /System be\nbrief ").as_deref(), Some("system|be\nbrief"));
        assert_eq!(parts("/oops").as_deref(), Some("oops|"));
        for text in ["hi", "/", "/etc/passwd", "/usr is a directory", "//model", "1/2"] {
            assert_eq!(parts(text), None, "{text}");
        }
    }
}
