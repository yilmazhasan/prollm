//! The config file, shared with the npm version: `~/.config/prollm/config.json`.

use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Map, Value, json};

use crate::settings::{Profile, SETTINGS};

/// An environment variable, if it is set to something.
pub fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|value| !value.is_empty())
}

pub fn home() -> PathBuf {
    std::env::home_dir().unwrap_or_default()
}

pub fn dir() -> PathBuf {
    if let Some(dir) = env("PROLLM_CONFIG_DIR") {
        return dir.into();
    }
    let base = if cfg!(windows) {
        env("APPDATA").map_or_else(|| home().join("AppData").join("Roaming"), PathBuf::from)
    } else {
        env("XDG_CONFIG_HOME").map_or_else(|| home().join(".config"), PathBuf::from)
    };
    base.join("prollm")
}

pub fn path() -> PathBuf {
    dir().join("config.json")
}

pub fn is_valid_name(name: &str) -> bool {
    name.starts_with(|c: char| c.is_ascii_alphanumeric())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

pub fn check_name(name: &str) -> Result<()> {
    if !is_valid_name(name) {
        bail!("invalid profile name \"{name}\": use letters, digits, \".\", \"_\" or \"-\"");
    }
    Ok(())
}

#[derive(Default)]
pub struct Config {
    pub default: Option<String>,
    /// In the order they were created.
    pub profiles: Vec<(String, Profile)>,
    /// Anything else in the file, kept for other versions.
    rest: Map<String, Value>,
}

impl Config {
    /// A missing file only means that there are no profiles yet.
    pub fn load() -> Result<Self> {
        let path = path();
        let shown = path.display();
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Self::default()),
            Err(e) => return Err(e).with_context(|| format!("cannot read {shown}")),
        };
        let parsed: Value =
            serde_json::from_str(&text).map_err(|_| anyhow!("{shown} is not valid JSON; fix or delete it"))?;
        let wrong = || anyhow!("{shown} is not a prollm config; fix or delete it");
        let Value::Object(mut rest) = parsed else {
            return Err(wrong());
        };
        let default = match rest.shift_remove("default") {
            None => None,
            Some(Value::String(name)) => Some(name),
            Some(_) => return Err(wrong()),
        };
        let saved = match rest.shift_remove("profiles") {
            None => Map::new(),
            Some(Value::Object(saved)) => saved,
            Some(_) => return Err(wrong()),
        };
        let mut profiles = Vec::new();
        for (name, value) in saved.into_iter().filter(|(name, _)| is_valid_name(name)) {
            let Value::Object(saved) = value else {
                bail!("profile \"{name}\" in {shown} is not an object");
            };
            for setting in SETTINGS {
                if saved.get(setting.key).is_some_and(|value| !setting.accepts(value)) {
                    bail!("{} of profile \"{name}\" in {shown} must be a {}", setting.label, setting.type_name());
                }
            }
            // Settings added since the profile was saved get their defaults.
            let mut profile = Profile::default();
            profile.0.extend(saved);
            profiles.push((name, profile));
        }
        Ok(Self { default, profiles, rest })
    }

    pub fn save(&self) -> Result<()> {
        let mut root = Map::new();
        if let Some(name) = &self.default {
            root.insert("default".into(), json!(name));
        }
        let profiles = self.profiles.iter().map(|(name, p)| (name.clone(), Value::Object(p.0.clone())));
        root.insert("profiles".into(), Value::Object(profiles.collect()));
        root.extend(self.rest.clone());
        let path = path();
        write_private(&path, &format!("{:#}\n", Value::Object(root)))
            .with_context(|| format!("cannot write {}", path.display()))
    }

    pub fn get(&self, name: &str) -> Option<&Profile> {
        self.profiles.iter().find(|(n, _)| n == name).map(|(_, p)| p)
    }

    pub fn put(&mut self, name: &str, profile: Profile) {
        match self.profiles.iter_mut().find(|(n, _)| n == name) {
            Some((_, old)) => *old = profile,
            None => self.profiles.push((name.to_owned(), profile)),
        }
    }

    /// The named profile, or the default one.
    pub fn resolve(&self, name: Option<&str>) -> Result<(String, Profile)> {
        if self.profiles.is_empty() {
            bail!("no profiles yet; set one up with `prollm init`");
        }
        let Some(wanted) = name.or(self.default.as_deref()) else {
            bail!("no default profile; pick one with `prollm profile default <name>`");
        };
        let Some(profile) = self.get(wanted) else {
            let names: Vec<_> = self.profiles.iter().map(|(n, _)| n.as_str()).collect();
            bail!("no profile named \"{wanted}\" (have: {})", names.join(", "));
        };
        Ok((wanted.to_owned(), profile.clone()))
    }

    pub fn remove(&mut self, name: &str) -> Result<()> {
        self.resolve(Some(name))?;
        self.profiles.retain(|(n, _)| n != name);
        if self.default.as_deref() == Some(name) {
            self.default = self.profiles.first().map(|(n, _)| n.clone());
        }
        Ok(())
    }
}

/// Writes a file only its owner can read, so that it is never half written:
/// a temporary file next to it, then a rename.
pub fn write_private(path: &Path, text: &str) -> Result<()> {
    let dir = path.parent().context("no directory")?;
    if !dir.exists() {
        let mut builder = fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        builder.create(dir)?;
    }
    // tempfile creates it with mode 0600.
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    file.write_all(text.as_bytes())?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}

/// True when other users can read the config file, which holds API keys.
pub fn is_exposed() -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::metadata(path()).is_ok_and(|m| m.permissions().mode() & 0o077 != 0)
    }
    #[cfg(not(unix))]
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        for good in ["work", "a", "0abc", "my_profile.v-2"] {
            assert!(is_valid_name(good), "{good}");
        }
        for bad in ["", "-flag", "_x", ".x", "has space", "../etc", "a/b", "çay", "__proto__"] {
            assert!(!is_valid_name(bad), "{bad}");
        }
    }
}
