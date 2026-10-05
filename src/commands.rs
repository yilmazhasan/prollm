use std::io::IsTerminal;

use anyhow::{Result, bail};
use dialoguer::theme::ColorfulTheme;
use dialoguer::{Confirm, Input, Password};

use crate::cli::CreateArgs;
use crate::profile::{Profile, validate_api_key, validate_name};
use crate::store::Store;

fn is_interactive() -> bool {
    std::io::stdin().is_terminal()
}

/// Fail with a clear message instead of hanging when run from a script/CI.
fn require_tty(flag: &str) -> Result<()> {
    if !is_interactive() {
        bail!("{flag} is required when not running in a terminal");
    }
    Ok(())
}

pub fn create(store: &Store, args: CreateArgs) -> Result<()> {
    let theme = ColorfulTheme::default();
    let mut file = store.load()?;

    // 1. Profile name
    let name = match args.name {
        Some(name) => {
            validate_name(&name)?;
            name
        }
        None => {
            require_tty("--name")?;
            Input::<String>::with_theme(&theme)
                .with_prompt("Profile name")
                .validate_with(|s: &String| validate_name(s))
                .interact_text()?
        }
    };

    // Check for duplicates before asking for secrets.
    if file.profiles.contains_key(&name) && !args.force {
        if !is_interactive() {
            bail!("profile '{name}' already exists (use --force to overwrite)");
        }
        let overwrite = Confirm::with_theme(&theme)
            .with_prompt(format!("Profile '{name}' already exists. Overwrite?"))
            .default(false)
            .interact()?;
        if !overwrite {
            bail!("aborted");
        }
    }

    // 2. API key (hidden input)
    let api_key = match args.api_key {
        Some(key) => key,
        None => {
            require_tty("--api-key")?;
            loop {
                let key = Password::with_theme(&theme)
                    .with_prompt("API key")
                    .interact()?;
                match validate_api_key(&key) {
                    Ok(()) => break key,
                    Err(e) => eprintln!("{e}"),
                }
            }
        }
    };

    // 3. System Prompt (optional)
    let system_prompt = match args.system_prompt {
        Some(p) => p,
        None => {
            require_tty("--system-prompt")?;
            Input::<String>::with_theme(&theme)
                .with_prompt("System Prompt (optional)")
                .allow_empty(true)
                .interact_text()?
        }
    };

    let profile = Profile::new(&api_key, &system_prompt)?;
    file.profiles.insert(name.clone(), profile);
    store.save(&file)?;

    println!("Saved profile '{name}' to {}", store.path().display());
    Ok(())
}

pub fn list(store: &Store) -> Result<()> {
    let file = store.load()?;
    if file.profiles.is_empty() {
        println!("No profiles yet. Create one with `proai profile create`.");
        return Ok(());
    }
    for name in file.profiles.keys() {
        println!("{name}");
    }
    Ok(())
}

pub fn show(store: &Store, name: &str) -> Result<()> {
    let file = store.load()?;
    let Some(profile) = file.profiles.get(name) else {
        bail!("profile '{name}' not found");
    };
    println!("name:    {name}");
    println!("api_key: {}", profile.masked_api_key());
    println!("system_prompt: {}", profile.system_prompt);
    Ok(())
}

pub fn delete(store: &Store, name: &str, yes: bool) -> Result<()> {
    let mut file = store.load()?;
    if !file.profiles.contains_key(name) {
        bail!("profile '{name}' not found");
    }

    if !yes {
        if !is_interactive() {
            bail!("refusing to delete without confirmation (use --yes)");
        }
        let confirmed = Confirm::with_theme(&ColorfulTheme::default())
            .with_prompt(format!("Delete profile '{name}'?"))
            .default(false)
            .interact()?;
        if !confirmed {
            bail!("aborted");
        }
    }

    file.profiles.remove(name);
    store.save(&file)?;
    println!("Deleted profile '{name}'");
    Ok(())
}
