use std::fmt;

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const MAX_NAME_LEN: usize = 64;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ValidationError {
    #[error("profile name cannot be empty")]
    EmptyName,
    #[error("profile name is too long (max {MAX_NAME_LEN} characters)")]
    NameTooLong,
    #[error(
        "profile name must start with a letter or digit and contain only letters, digits, '-' or '_'"
    )]
    InvalidName,
    #[error("API key cannot be empty")]
    EmptyApiKey,
}

/// A stored profile. The name is the key in the profiles file, not a field.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Profile {
    pub api_key: String,
    #[serde(default)]
    pub system_prompt: String,
}

impl Profile {
    pub fn new(api_key: &str, system_prompt: &str) -> Result<Self, ValidationError> {
        validate_api_key(api_key)?;
        Ok(Self {
            api_key: api_key.trim().to_owned(),
            system_prompt: system_prompt.trim().to_owned(),
        })
    }

    /// API key safe to print: `****abcd`.
    pub fn masked_api_key(&self) -> String {
        let chars: Vec<char> = self.api_key.chars().collect();
        if chars.len() <= 8 {
            return "*".repeat(8);
        }
        let tail: String = chars[chars.len() - 4..].iter().collect();
        format!("****{tail}")
    }
}

// Manual Debug so the API key never leaks into logs or panic messages.
impl fmt::Debug for Profile {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Profile")
            .field("api_key", &self.masked_api_key())
            .field("system_prompt", &self.system_prompt)
            .finish()
    }
}

pub fn validate_name(name: &str) -> Result<(), ValidationError> {
    let first = name.chars().next().ok_or(ValidationError::EmptyName)?;
    if name.chars().count() > MAX_NAME_LEN {
        return Err(ValidationError::NameTooLong);
    }
    let valid_chars = name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !first.is_ascii_alphanumeric() || !valid_chars {
        return Err(ValidationError::InvalidName);
    }
    Ok(())
}

pub fn validate_api_key(key: &str) -> Result<(), ValidationError> {
    if key.trim().is_empty() {
        return Err(ValidationError::EmptyApiKey);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_valid_names() {
        for name in ["work", "dev-1", "my_profile", "A", "0abc"] {
            assert_eq!(validate_name(name), Ok(()), "{name}");
        }
    }

    #[test]
    fn rejects_invalid_names() {
        assert_eq!(validate_name(""), Err(ValidationError::EmptyName));
        assert_eq!(
            validate_name(&"a".repeat(MAX_NAME_LEN + 1)),
            Err(ValidationError::NameTooLong)
        );
        for name in ["-flag", "_x", "has space", "../etc", "a/b", "çay"] {
            assert_eq!(
                validate_name(name),
                Err(ValidationError::InvalidName),
                "{name}"
            );
        }
    }

    #[test]
    fn rejects_blank_api_key() {
        assert_eq!(Profile::new("   ", "x"), Err(ValidationError::EmptyApiKey));
    }

    #[test]
    fn trims_input() {
        let p = Profile::new("  key123  ", "  hello ").unwrap();
        assert_eq!(p.api_key, "key123");
        assert_eq!(p.system_prompt, "hello");
    }

    #[test]
    fn masks_api_key() {
        let long = Profile::new("sk-1234567890abcd", "").unwrap();
        assert_eq!(long.masked_api_key(), "****abcd");

        let short = Profile::new("abc", "").unwrap();
        assert_eq!(short.masked_api_key(), "********");
    }

    #[test]
    fn debug_does_not_leak_api_key() {
        let p = Profile::new("sk-supersecret-9999", "").unwrap();
        let debug = format!("{p:?}");
        assert!(!debug.contains("supersecret"));
        assert!(debug.contains("****9999"));
    }
}
