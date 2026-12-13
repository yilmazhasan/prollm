//! The command line: what is an option, what is a command, and what is the prompt.

use std::ffi::OsString;
use std::io::{self, IsTerminal};

use anyhow::{Result, bail};
use clap::{Arg, ArgAction, ArgMatches, Command};
use serde_json::{Value, json};

use crate::api::{Reply, Request, ask, user_message};
use crate::commands::{self, switch};
use crate::config::{self, Config};
use crate::inputs::{load_schema, load_tools, tool_choice};
use crate::output::{Printer, clean, find_json, pretty};
use crate::providers::{detect, find_key, is_loopback};
use crate::settings::{Kind, Profile, SETTINGS, setting};
use crate::terminal::{Spinner, copy, note, piped_input, print, use_color};

fn value(name: &'static str, help: &'static str) -> Arg {
    Arg::new(name).long(name).value_name("value").help(help).allow_hyphen_values(true)
}

/// `--name` and `--no-name`; the last one wins.
fn on_off(name: &'static str, on: &'static str, off: &'static str) -> [Arg; 2] {
    let no = format!("no-{name}");
    [
        Arg::new(name).long(name).help(on).action(ArgAction::SetTrue).overrides_with(no.clone()),
        Arg::new(no.clone()).long(no).help(off).action(ArgAction::SetTrue).overrides_with(name),
    ]
}

fn with_settings(mut command: Command) -> Command {
    for s in SETTINGS {
        command = match s.kind {
            Kind::Bool => command.args(on_off(s.flag, s.description, "turn that off")),
            _ => command.arg(value(s.flag, s.description)),
        };
    }
    command
}

fn command() -> Command {
    let name = || Arg::new("name").value_name("name");
    let profile = Command::new("profile")
        .alias("p")
        .about("Manage profiles (API key, system prompt, base URL, ...)")
        .args_conflicts_with_subcommands(true)
        .disable_help_subcommand(true)
        .arg(name().help("profile to show (default: the default profile)"))
        .subcommand(Command::new("ls").alias("list").about("List profiles"))
        .subcommand(
            with_settings(
                Command::new("new").alias("n").about("Create a profile; asks for the settings unless flags are given"),
            )
            .arg(name()),
        )
        .subcommand(Command::new("default").about("Set the default profile").arg(name().required(true)))
        .subcommand(
            Command::new("set")
                .about("Same as `default`, as a flag")
                .arg(value("default", "profile to use by default").required(true)),
        )
        .subcommand(
            with_settings(
                Command::new("configure")
                    .alias("config")
                    .about("Change settings of a profile; asks for each unless flags are given"),
            )
            .arg(name().help("profile to change (default: the default profile)")),
        )
        .subcommand(Command::new("rm").about("Delete a profile").arg(name().required(true)))
        .subcommand(Command::new("path").about("Print the config file location"));
    let init = Command::new("init")
        .about("Set up a profile: pick a provider, find or enter an API key")
        .arg(value("provider", "skip the questions and use this provider: openai, anthropic, ollama, custom"))
        .arg(value("name", "profile name (default: the provider)"))
        .arg(value("api-key", "API key, or - to read it from stdin (default: found in the environment at run time)"))
        .arg(value("base-url", "API base URL (needed for custom)"))
        .arg(value("model", "model name (default: the provider's)"))
        .arg(value("claude-dir", "Claude config dir whose settings.json has ANTHROPIC_API_KEY (default: ~/.claude)"))
        .arg(Arg::new("force").long("force").help("replace a profile with the same name").action(ArgAction::SetTrue));

    let chat = Command::new("chat")
        .about("Have a conversation; it is saved so you can resume it")
        .override_usage("prollm chat [options] [message]...\n       prollm chat ls\n       prollm chat rm <id>...")
        .disable_help_subcommand(true)
        .arg(value("profile", "use this profile instead of the default").short('p').value_name("name"))
        .arg(value("model", "use this model").short('m'))
        .arg(value("system-prompt", "use this system prompt").short('s').value_name("text"))
        .arg(value("temperature", "use this temperature, 0-2").value_name("n"))
        .arg(Arg::new("no-stream").long("no-stream").help("show answers only when complete").action(ArgAction::SetTrue))
        .arg(
            Arg::new("resume")
                .long("resume")
                .short('r')
                .value_name("id")
                .num_args(0..=1)
                .default_missing_value("")
                .help("continue a saved chat (default: the latest)"),
        )
        .arg(Arg::new("no-save").long("no-save").help("do not save this chat").action(ArgAction::SetTrue))
        .arg(Arg::new("message").num_args(0..).hide(true))
        .subcommand(Command::new("ls").about("List saved chats"))
        .subcommand(
            Command::new("rm")
                .about("Delete saved chats")
                .arg(Arg::new("id").num_args(0..))
                .arg(Arg::new("all").long("all").help("delete every saved chat").action(ArgAction::SetTrue)),
        );

    Command::new("prollm")
        .version(env!("CARGO_PKG_VERSION"))
        .about("Prompt AI models from your terminal.")
        .override_usage("prollm [options] <prompt>...\n       prollm <command>")
        .after_help(
            "Options go before the prompt. After its first word, everything is prompt text.\n\n\
             Examples:\n  \
             $ prollm What is the capital of France?\n  \
             $ prollm -p work 'Summarize this' < notes.md\n  \
             $ prollm --json 'List three French cities with their population'\n  \
             $ prollm --tools tools.json 'What is the weather in Paris?'\n  \
             $ prollm chat\n  \
             $ prollm -- profile is a word I want to ask about",
        )
        .disable_help_subcommand(true)
        .arg(value("profile", "use this profile instead of the default").short('p').value_name("name"))
        .arg(value("model", "override the model for this prompt").short('m'))
        .arg(value("system-prompt", "override the system prompt for this prompt").short('s').value_name("text"))
        .arg(value("temperature", "override the temperature for this prompt, 0-2").value_name("n"))
        .arg(
            Arg::new("json")
                .long("json")
                .short('j')
                .help("ask for a JSON reply, and fail if it is not valid JSON")
                .action(ArgAction::SetTrue),
        )
        .arg(value("schema", "ask for JSON matching the JSON Schema in this file (implies --json)").value_name("file"))
        .arg(
            value("tools", "offer the functions in this JSON file; calls are printed as JSON, not run")
                .short('t')
                .value_name("file"),
        )
        .arg(value("tool-choice", "auto (default), none, required, or a tool name").value_name("choice"))
        .arg(Arg::new("raw").long("raw").help("do not reformat JSON answers").action(ArgAction::SetTrue))
        .args(on_off("stream", "show the answer as it is written, even when piped", "wait for the complete answer"))
        .args(on_off("copy", "copy the response to the clipboard", "do not copy the response to the clipboard"))
        .arg(Arg::new("prompt").value_name("prompt").num_args(0..).hide(true))
        .subcommand(init)
        .subcommand(profile)
        .subcommand(chat)
}

/// The words of a prompt need no quotes, so from the first one on nothing is an option any
/// more. Puts a `--` there, unless that word is a command.
fn mark_prompt(command: &Command, args: &mut Vec<OsString>, mut i: usize) {
    // An optional value is one if it does not look like an option.
    let values = |found: Option<&Arg>, next: Option<&OsString>| match found.and_then(Arg::get_num_args) {
        Some(range) if range.min_values() > 0 => 1,
        Some(range) if range.max_values() > 0 => {
            usize::from(next.is_some_and(|n| !n.to_string_lossy().starts_with('-')))
        }
        _ => 0,
    };
    while let Some(arg) = args.get(i) {
        let text = arg.to_string_lossy().into_owned();
        i += 1;
        if let Some(long) = text.strip_prefix("--") {
            if long.is_empty() {
                return;
            }
            if !long.contains('=') {
                i += values(command.get_arguments().find(|a| a.get_long() == Some(long)), args.get(i));
            }
        } else if let Some(short) = text.strip_prefix('-').filter(|s| !s.is_empty()) {
            // `-m x`, `-mx` and `-jm x` are all possible.
            let mut rest = short.chars();
            while let Some(c) = rest.next() {
                let found = command.get_arguments().find(|a| a.get_short() == Some(c));
                if found.is_some_and(|a| a.get_action().takes_values()) {
                    if rest.as_str().is_empty() {
                        i += values(found, args.get(i));
                    }
                    break;
                }
            }
        } else {
            match command.find_subcommand(&text) {
                None => args.insert(i - 1, "--".into()),
                // The first message of a chat needs no quotes either.
                Some(chat) if text == "chat" => mark_prompt(chat, args, i),
                Some(_) => {}
            }
            return;
        }
    }
}

/// Runs the program; the result is its exit status.
pub fn run(mut args: Vec<OsString>) -> Result<u8> {
    let mut command = command();
    command.build();
    mark_prompt(&command, &mut args, 0);
    let matches = match command.clone().no_binary_name(true).try_get_matches_from(args) {
        Ok(matches) => matches,
        Err(e) => {
            let _ = e.print();
            return Ok(u8::from(e.use_stderr()));
        }
    };
    match matches.subcommand() {
        Some(("chat", args)) => crate::chat::run(args, &matches).map(|()| 0),
        Some(("init", args)) => commands::init(args).map(|()| 0),
        Some(("profile", args)) => commands::profile(args).map(|()| 0),
        _ => prompt(&matches, command),
    }
}

/// The chosen profile; before any exists, one built from a key found in the environment.
pub fn pick_profile(name: Option<&str>) -> Result<Profile> {
    let config = Config::load()?;
    if config::is_exposed() {
        note(&format!("warning: {} is readable by other users; run chmod 600 on it", config::path().display()));
    }
    if name.is_none()
        && config.profiles.is_empty()
        && let Some((provider, profile, found)) = detect()
    {
        if io::stderr().is_terminal() {
            note(&format!(
                "(no profile yet: using {} with the key from {}; `prollm init` saves one)",
                provider.label, found.source
            ));
        }
        return Ok(profile);
    }
    Ok(config.resolve(name)?.1)
}

/// The key for a request; warns before it is sent unencrypted.
pub fn key_for(profile: &Profile) -> Option<String> {
    let key = find_key(profile)?.key;
    if profile.base_url().to_lowercase().starts_with("http:") && !is_loopback(profile.base_url()) {
        note(&format!("warning: sending the API key unencrypted to {}; use https", profile.base_url()));
    }
    Some(key)
}

fn prompt(args: &ArgMatches, mut command: Command) -> Result<u8> {
    let text = |flag: &str| args.get_one::<String>(flag);
    let words: Vec<&str> = args.get_many::<String>("prompt").unwrap_or_default().map(String::as_str).collect();
    // Piped input is appended to the prompt: `cat notes.md | prollm summarize this`
    let parts = [words.join(" ").trim().to_owned(), piped_input()?.trim().to_owned()];
    let question = parts.into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join("\n\n");
    if question.is_empty() {
        command.print_help()?;
        return Ok(0);
    }
    // Read the files first, so a typo fails before anything is sent.
    let tools = text("tools").map(|path| load_tools(path)).transpose()?;
    let tool_choice = match (text("tool-choice"), &tools) {
        (None, _) => None,
        (Some(_), None) => bail!("--tool-choice needs --tools"),
        (Some(choice), Some(tools)) => Some(tool_choice(choice, tools)?),
    };
    let schema = text("schema").map(|path| load_schema(path)).transpose()?;
    let json = args.get_flag("json") || schema.is_some();
    let complete = json || tools.is_some();
    if complete && args.get_flag("stream") {
        bail!("--stream cannot be combined with --json, --schema or --tools");
    }
    let temperature = text("temperature").map(|raw| setting("temperature").parse(raw)).transpose()?;

    let mut profile = pick_profile(text("profile").map(String::as_str))?;
    for (flag, key) in [("model", "model"), ("system-prompt", "systemPrompt")] {
        if let Some(value) = text(flag) {
            profile.set(key, Some(json!(value)));
        }
    }
    if let Some(value) = temperature {
        profile.set("temperature", value);
    }
    let key = key_for(&profile);

    let terminal = io::stdout().is_terminal();
    let format = profile.flag("formatJson") && !args.get_flag("raw");
    // By default only terminals get a streamed answer; pipes get it complete.
    let stream = !complete && switch(args, "stream").unwrap_or(profile.flag("stream") && terminal);
    let messages = vec![user_message(&question)];
    let request = Request { api_key: key.as_deref(), messages, json, schema, tools, tool_choice, stream };

    let mut spinner = Spinner::start();
    let mut printer = Printer::new(
        |piece: &str| {
            spinner.stop();
            print(piece);
        },
        terminal,
        format,
    );
    let result = ask(&profile, &request, || false, |piece| printer.push(piece));
    printer.end();
    let streamed = printer.started;
    spinner.stop();
    let Reply { content: answer, tool_calls, .. } = result?;

    let called = !tool_calls.is_empty();
    // Tool calls are always printed as JSON; what came along with them goes to stderr.
    let format = format || called;
    let found = if called {
        Some(Value::Array(tool_calls))
    } else if json {
        find_json(&answer, true)
    } else {
        (format && !streamed).then(|| find_json(&answer, false)).flatten()
    };
    let plain = match &found {
        Some(value) if format => pretty(value, false),
        Some(value) => value.to_string(),
        None => answer.trim().to_owned(),
    };
    if !streamed {
        let shown = match &found {
            Some(value) if format && use_color(&io::stdout()) => pretty(value, true),
            _ if terminal => clean(&plain),
            _ => plain.clone(),
        };
        print(&format!("{shown}\n"));
    }
    if called && !answer.trim().is_empty() {
        note(answer.trim());
    }
    let failed = json && found.is_none();
    if failed {
        note("prollm: the reply is not valid JSON");
    }
    if switch(args, "copy").unwrap_or(profile.flag("copy")) {
        copy(&plain);
    }
    Ok(u8::from(failed))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_command_line_is_consistent() {
        command().debug_assert();
    }

    #[test]
    fn the_prompt_starts_at_the_first_word() {
        let mut command = command();
        command.build();
        let marked = |args: &str| {
            let mut args: Vec<_> = args.split_whitespace().map(OsString::from).collect();
            mark_prompt(&command, &mut args, 0);
            args.join(" ".as_ref()).into_string().unwrap()
        };
        for (args, expected) in [
            ("explain -m here", "-- explain -m here"),
            ("-m x explain --json", "-m x -- explain --json"),
            ("-mx hi", "-mx -- hi"),
            ("-jm x hi", "-jm x -- hi"),
            ("-j hi", "-j -- hi"),
            ("--model=x hi", "--model=x -- hi"),
            ("--no-copy hi -- there", "--no-copy -- hi -- there"),
            ("-- profile ls", "-- profile ls"),
            ("profile ls", "profile ls"),
            ("p work", "p work"),
            ("init --force", "init --force"),
            ("-s", "-s"),
            ("chat", "chat"),
            ("chat hi -m x", "chat -- hi -m x"),
            ("-p a chat -m x hi", "-p a chat -m x -- hi"),
            ("chat --resume", "chat --resume"),
            ("chat -r 20261213-7b6415 hi", "chat -r 20261213-7b6415 -- hi"),
            ("chat --resume --no-save hi", "chat --resume --no-save -- hi"),
            ("chat rm --all", "chat rm --all"),
        ] {
            assert_eq!(marked(args), expected);
        }
    }
}
