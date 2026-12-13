use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use crate::profile::Profile;

pub const APP_NAME: &str = "proai";
const PROFILES_FILE: &str = "profiles.toml";

/// On-disk format:
///
/// ```toml
/// [profiles.work]
/// api_key = "..."
/// system_prompt = "..."
/// ```
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct ProfileFile {
    #[serde(default)]
    pub profiles: BTreeMap<String, Profile>,
}

/// `$XDG_CONFIG_HOME/proai`, falling back to `~/.config/proai` on Unix;
/// the platform config dir (e.g. `%APPDATA%\proai`) elsewhere.
pub fn default_config_dir() -> Result<PathBuf> {
    platform_config_dir()
        .map(|dir| dir.join(APP_NAME))
        .context("could not determine the config directory (is $HOME set?)")
}

#[cfg(unix)]
fn platform_config_dir() -> Option<PathBuf> {
    std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute()) // XDG spec: ignore relative paths
        .or_else(|| dirs::home_dir().map(|home| home.join(".config")))
}

#[cfg(not(unix))]
fn platform_config_dir() -> Option<PathBuf> {
    dirs::config_dir()
}

pub struct Store {
    dir: PathBuf,
}

impl Store {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    pub fn path(&self) -> PathBuf {
        self.dir.join(PROFILES_FILE)
    }

    /// A missing file is not an error: it just means no profiles yet.
    pub fn load(&self) -> Result<ProfileFile> {
        let path = self.path();
        match fs::read_to_string(&path) {
            Ok(contents) => toml::from_str(&contents)
                .with_context(|| format!("failed to parse {}", path.display())),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(ProfileFile::default()),
            Err(e) => Err(e).with_context(|| format!("failed to read {}", path.display())),
        }
    }

    /// Atomic write: temp file in the same dir, fsync, then rename over the target.
    /// A crash mid-write can never leave a half-written profiles file.
    pub fn save(&self, file: &ProfileFile) -> Result<()> {
        if !self.dir.exists() {
            fs::create_dir_all(&self.dir)
                .with_context(|| format!("failed to create {}", self.dir.display()))?;
            restrict_permissions(&self.dir, 0o700)?;
        }

        let contents = toml::to_string_pretty(file).context("failed to serialize profiles")?;
        let path = self.path();

        let mut tmp = tempfile::NamedTempFile::new_in(&self.dir)
            .context("failed to create temporary file")?;
        restrict_permissions(tmp.path(), 0o600)?; // file holds API keys
        tmp.write_all(contents.as_bytes())?;
        tmp.as_file().sync_all()?;
        tmp.persist(&path)
            .map_err(|e| e.error)
            .with_context(|| format!("failed to write {}", path.display()))?;
        Ok(())
    }
}

#[cfg(unix)]
fn restrict_permissions(path: &Path, mode: u32) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode))
        .with_context(|| format!("failed to set permissions on {}", path.display()))
}

#[cfg(not(unix))]
fn restrict_permissions(_path: &Path, _mode: u32) -> Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Profile {
        Profile::new("sk-test-key-123456", "Be concise.").unwrap()
    }

    #[test]
    fn missing_file_loads_empty() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        assert!(store.load().unwrap().profiles.is_empty());
    }

    #[test]
    fn save_and_load_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        // Nested dir proves save() creates missing directories.
        let store = Store::new(dir.path().join("nested").join(APP_NAME));

        let mut file = ProfileFile::default();
        file.profiles.insert("work".into(), sample());
        store.save(&file).unwrap();

        let loaded = store.load().unwrap();
        assert_eq!(loaded.profiles.get("work"), Some(&sample()));
    }

    #[test]
    fn corrupt_file_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        fs::write(store.path(), "this is [not valid toml").unwrap();

        let err = store.load().unwrap_err();
        assert!(format!("{err:#}").contains("failed to parse"));
    }

    #[cfg(unix)]
    #[test]
    fn profiles_file_is_private() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().join(APP_NAME));
        store.save(&ProfileFile::default()).unwrap();

        let mode = fs::metadata(store.path()).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }
}
