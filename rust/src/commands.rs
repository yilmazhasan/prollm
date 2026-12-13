//! `prollm init` and `prollm profile`.

use std::io::{self, IsTerminal};

use anyhow::{Result, anyhow, bail};
use clap::ArgMatches;
use dialoguer::{Confirm, Input, Password, Select};
use serde_json::{Value, json};

use crate::config::{self, Config, check_name};
use crate::providers::{PROVIDERS, Provider, claude_dir, find_key, is_loopback};
use crate::settings::{Kind, Profile, SETTINGS, Setting, setting};
use crate::terminal::{print, read_stdin};

fn say(line: &str) {
    print(&format!("{line}\n"));
}

pub fn mask(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    match chars.len() {
        0..=8 => "****".into(),
        n => format!("{}...{}", chars[..3].iter().collect::<String>(), chars[n - 4..].iter().collect::<String>()),
    }
}

fn require_terminal(hint: &str) -> Result<()> {
    if !io::stdin().is_terminal() {
        bail!("this needs an interactive terminal; {hint}");
    }
    // The questions hide the cursor, so Ctrl+C has to bring it back.
    let _ = ctrlc::set_handler(|| {
        eprint!("\x1b[?25h");
        std::process::exit(130);
    });
    Ok(())
}
const USE_FLAGS: &str = "pass settings as flags instead (see --help)";

/// `--api-key -` reads the key from stdin, which keeps it out of the shell history and the process list.
fn read_secret(raw: &str) -> Result<String> {
    Ok(match raw {
        "-" if io::stdin().is_terminal() => Password::new().with_prompt("API key").interact()?.trim().to_owned(),
        "-" => read_stdin()?.trim().to_owned(),
        _ => raw.trim().to_owned(),
    })
}

/// The value of a pair of flags like `--copy` and `--no-copy`.
pub fn switch(args: &ArgMatches, flag: &str) -> Option<bool> {
    if args.get_flag(flag) { Some(true) } else { args.get_flag(&format!("no-{flag}")).then_some(false) }
}

/// Applies the setting flags that were passed; returns whether there were any.
fn apply_flags(profile: &mut Profile, args: &ArgMatches) -> Result<bool> {
    let mut any = false;
    for s in SETTINGS {
        let value = match s.kind {
            Kind::Bool => switch(args, s.flag).map(|on| Some(json!(on))),
            Kind::Secret => {
                args.get_one::<String>(s.flag).map(|raw| read_secret(raw)).transpose()?.map(|k| Some(json!(k)))
            }
            _ => args.get_one::<String>(s.flag).map(|raw| s.parse(raw)).transpose()?,
        };
        if let Some(value) = value {
            profile.set(s.key, value);
            any = true;
        }
    }
    Ok(any)
}

fn ask_text(prompt: &str, current: &str, check: impl Fn(&str) -> Result<()>) -> Result<String> {
    let input = Input::<String>::new().with_prompt(prompt).allow_empty(true);
    let input = if current.is_empty() { input } else { input.with_initial_text(current) };
    Ok(input.validate_with(|text: &String| check(text).map_err(|e| e.to_string())).interact_text()?)
}

fn ask(profile: &mut Profile, s: &Setting) -> Result<()> {
    let current = profile.0.get(s.key).cloned();
    let value = match s.kind {
        Kind::Secret => {
            let old = profile.text(s.key).to_owned();
            let hint = if old.is_empty() {
                "enter to look it up in the environment".into()
            } else {
                format!("enter to keep {}", mask(&old))
            };
            let key =
                Password::new().with_prompt(format!("{} ({hint})", s.label)).allow_empty_password(true).interact()?;
            Some(json!(if key.trim().is_empty() { old.as_str() } else { key.trim() }))
        }
        Kind::Bool => Some(json!(Confirm::new().with_prompt(s.label).default(profile.flag(s.key)).interact()?)),
        Kind::Number | Kind::Text => {
            let prompt = if s.kind == Kind::Number {
                format!("{} (blank for {})", s.label, s.empty)
            } else {
                s.label.to_owned()
            };
            let shown = match &current {
                Some(Value::String(text)) => text.clone(),
                Some(value) => value.to_string(),
                None => String::new(),
            };
            s.parse(&ask_text(&prompt, &shown, |text| s.parse(text).map(drop))?)?
        }
    };
    profile.set(s.key, value);
    Ok(())
}

/// Asks the basic settings, then the advanced ones if the user wants more.
fn ask_all(profile: &mut Profile) -> Result<()> {
    for s in SETTINGS.iter().filter(|s| !s.advanced) {
        ask(profile, s)?;
    }
    if Confirm::new().with_prompt("more?").default(false).interact()? {
        for s in SETTINGS.iter().filter(|s| s.advanced) {
            ask(profile, s)?;
        }
    }
    Ok(())
}

fn ask_name(config: &Config, suggestion: &str, replace: bool) -> Result<String> {
    let name = ask_text("Profile name", suggestion, |name| {
        check_name(name.trim())?;
        if !replace && config.get(name.trim()).is_some() {
            bail!("profile \"{}\" already exists", name.trim());
        }
        Ok(())
    })?;
    Ok(name.trim().to_owned())
}

pub fn profile(args: &ArgMatches) -> Result<()> {
    let name = |args: &ArgMatches| args.get_one::<String>("name").cloned();
    match args.subcommand() {
        None => show(name(args).as_deref()),
        Some(("ls", _)) => list(),
        Some(("new", args)) => create(name(args), args),
        Some(("default", args)) => make_default(&name(args).unwrap_or_default()),
        Some(("set", args)) => make_default(args.get_one::<String>("default").map_or("", String::as_str)),
        Some(("configure", args)) => {
            let mut config = Config::load()?;
            let (name, mut profile) = config.resolve(name(args).as_deref())?;
            if !apply_flags(&mut profile, args)? {
                require_terminal(USE_FLAGS)?;
                ask_all(&mut profile)?;
            }
            config.put(&name, profile);
            config.save()?;
            say(&format!("Updated profile \"{name}\"."));
            Ok(())
        }
        Some(("rm", args)) => {
            let name = name(args).unwrap_or_default();
            let mut config = Config::load()?;
            let was_default = config.default.as_deref() == Some(&name);
            config.remove(&name)?;
            config.save()?;
            let next = config
                .default
                .filter(|_| was_default)
                .map(|n| format!(" Default profile is now \"{n}\"."))
                .unwrap_or_default();
            say(&format!("Deleted profile \"{name}\".{next}"));
            Ok(())
        }
        Some(("path", _)) => {
            say(&config::path().display().to_string());
            Ok(())
        }
        Some((other, _)) => Err(anyhow!("unknown command {other}")),
    }
}

fn show(name: Option<&str>) -> Result<()> {
    let config = Config::load()?;
    let (name, profile) = config.resolve(name)?;
    say(&format!("{name}{}", if config.default.as_deref() == Some(&name) { " (default)" } else { "" }));
    let width = SETTINGS.iter().map(|s| s.label.len()).max().unwrap_or_default();
    for s in SETTINGS {
        let value = match (s.kind, profile.0.get(s.key)) {
            (Kind::Secret, _) if !profile.text(s.key).is_empty() => mask(profile.text(s.key)),
            (Kind::Secret, _) => {
                find_key(&profile).map_or("(not set)".into(), |found| format!("(not set, using {})", found.source))
            }
            (Kind::Bool, _) => if profile.flag(s.key) { "yes" } else { "no" }.into(),
            (_, Some(Value::String(text))) if !text.is_empty() => text.clone(),
            (_, Some(value)) if value.is_number() => value.to_string(),
            _ => s.empty.into(),
        };
        say(&format!("  {:width$}  {value}", s.label));
    }
    Ok(())
}

fn list() -> Result<()> {
    let config = Config::load()?;
    if config.profiles.is_empty() {
        say("No profiles yet. Set one up with `prollm init`.");
    }
    let width = config.profiles.iter().map(|(name, _)| name.len()).max().unwrap_or_default();
    for (name, profile) in &config.profiles {
        let mark = if config.default.as_ref() == Some(name) { '*' } else { ' ' };
        say(&format!("{mark} {name:width$}  {}  {}", profile.text("model"), profile.base_url()));
    }
    Ok(())
}

fn make_default(name: &str) -> Result<()> {
    let mut config = Config::load()?;
    config.resolve(Some(name))?;
    config.default = Some(name.to_owned());
    config.save()?;
    say(&format!("Default profile is now \"{name}\"."));
    Ok(())
}

fn create(name: Option<String>, args: &ArgMatches) -> Result<()> {
    let mut config = Config::load()?;
    let mut profile = Profile::default();
    let interactive = !apply_flags(&mut profile, args)?;
    let name = match name {
        Some(name) => name,
        None if !interactive => bail!("a profile name is required when passing flags"),
        None => {
            require_terminal(USE_FLAGS)?;
            ask_name(&config, "", false)?
        }
    };
    check_name(&name)?;
    if config.get(&name).is_some() {
        bail!("profile \"{name}\" already exists");
    }
    if interactive {
        require_terminal(USE_FLAGS)?;
        ask_all(&mut profile)?;
    }
    config.put(&name, profile);
    let default = config.default.is_none()
        || (interactive && Confirm::new().with_prompt("Make it the default profile?").default(false).interact()?);
    if default {
        config.default = Some(name.clone());
    }
    config.save()?;
    say(&format!("Created profile \"{name}\"{}.", if default { " and set it as the default" } else { "" }));
    Ok(())
}

pub fn init(args: &ArgMatches) -> Result<()> {
    let text = |flag: &str| args.get_one::<String>(flag);
    let force = args.get_flag("force");
    let mut config = Config::load()?;
    let interactive = text("provider").is_none();
    let provider = match text("provider").map(String::as_str) {
        None => {
            require_terminal("pass --provider to skip the questions (see `prollm init --help`)")?;
            choose_provider()?
        }
        Some("custom") => None,
        Some(id) => Some(Provider::find(id).ok_or_else(|| {
            let ids: Vec<_> = PROVIDERS.iter().map(|p| p.id).collect();
            anyhow!("unknown provider \"{id}\" (have: {}, custom)", ids.join(", "))
        })?),
    };

    let mut profile = provider.map_or_else(Profile::default, Provider::profile);
    if let Some(dir) = text("claude-dir") {
        profile.set("claudeDir", Some(json!(dir.trim())));
    }
    let required = |flag: &str, key: &str, question: &str, profile: &mut Profile| -> Result<()> {
        let s = setting(key);
        let value = match text(flag) {
            Some(raw) => s.parse(raw)?,
            None if provider.is_some() && (!interactive || key == "baseUrl") => return Ok(()),
            None if !interactive => bail!("--provider custom needs --{flag}"),
            None => {
                let current = if provider.is_some() { profile.text(key).to_owned() } else { String::new() };
                s.parse(&ask_text(question, &current, |text| s.parse(text).map(drop))?)?
            }
        };
        profile.set(key, value);
        Ok(())
    };
    required("base-url", "baseUrl", "Base URL", &mut profile)?;
    if let Some(raw) = text("api-key") {
        profile.set("apiKey", Some(json!(read_secret(raw)?)));
    } else if interactive {
        ask_key(&mut profile, provider)?;
    }
    required("model", "model", "Model", &mut profile)?;

    let base = provider.map_or("custom", |p| p.id);
    let name = match text("name") {
        Some(name) => name.clone(),
        None if interactive => {
            let free = std::iter::once(base.to_owned())
                .chain((2..).map(|i| format!("{base}-{i}")))
                .find(|n| config.get(n).is_none());
            ask_name(&config, &free.unwrap_or_default(), force)?
        }
        None => base.to_owned(),
    };
    check_name(&name)?;
    if config.get(&name).is_some() && !force {
        bail!("profile \"{name}\" already exists (pass --force to replace it)");
    }
    let default = config.default.is_none()
        || config.default.as_ref() == Some(&name)
        || (interactive
            && Confirm::new().with_prompt(format!("Make \"{name}\" the default profile?")).default(true).interact()?);
    if default {
        config.default = Some(name.clone());
    }
    let has_key = find_key(&profile).is_some() || is_loopback(profile.base_url());
    config.put(&name, profile);
    config.save()?;

    say(&format!(
        "Saved profile \"{name}\"{} to {}.",
        if default { " as the default" } else { "" },
        config::path().display()
    ));
    if !has_key {
        say("It has no API key yet: add one with `prollm profile configure --api-key -`.");
    }
    say(&format!("Try it: prollm {}Say hello", if default { String::new() } else { format!("-p {name} ") }));
    Ok(())
}

fn choose_provider() -> Result<Option<&'static Provider>> {
    let found: Vec<_> = PROVIDERS.iter().map(|p| find_key(&p.profile())).collect();
    let mut items: Vec<String> = PROVIDERS
        .iter()
        .zip(&found)
        .map(|(provider, found)| match (found, provider.key_env) {
            (Some(found), _) => format!("{}  (key found in {})", provider.label, found.source),
            (None, Some(_)) => format!("{}  (no key found yet)", provider.label),
            (None, None) => provider.label.to_owned(),
        })
        .collect();
    items.push("Other OpenAI-compatible server".into());
    let first = found.iter().position(Option::is_some).unwrap_or_default();
    Ok(PROVIDERS.get(Select::new().with_prompt("Provider").items(&items).default(first).interact()?))
}

/// Asks for a key only when none can be found, and never copies a found one into the config.
fn ask_key(profile: &mut Profile, provider: Option<&Provider>) -> Result<()> {
    if let Some(found) = find_key(profile) {
        say(&format!(
            "Using the API key from {}. It is read when you prompt, not copied into the config.",
            found.source
        ));
        return Ok(());
    }
    if is_loopback(profile.base_url()) {
        return Ok(());
    }
    let variable = provider.and_then(|p| p.key_env).unwrap_or("PROLLM_API_KEY");
    let key = Password::new()
        .with_prompt(format!("API key (enter to set ${variable} later)"))
        .allow_empty_password(true)
        .interact()?;
    profile.set("apiKey", Some(json!(key.trim())));
    if key.trim().is_empty()
        && variable == "ANTHROPIC_API_KEY"
        && claude_dir(profile).join(".credentials.json").exists()
    {
        say(
            "Note: prollm cannot use your Claude Code login. It needs an API key from https://platform.claude.com/settings/keys.",
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_masked() {
        assert_eq!(mask("sk-1234567890abcd"), "sk-...abcd");
        assert_eq!(mask("short"), "****");
        assert_eq!(mask("çççççççççç"), "ççç...çççç");
    }
}
