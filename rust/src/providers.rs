//! Known servers, and where the key for a server may come from.

use std::fs;
use std::path::PathBuf;

use serde_json::{Value, json};
use url::{Host, Url};

use crate::config::{env, home};
use crate::settings::Profile;

pub struct Provider {
    pub id: &'static str,
    pub label: &'static str,
    pub base_url: &'static str,
    pub model: &'static str,
    /// The variable with this provider's key; only used for its own host.
    pub key_env: Option<&'static str>,
}

#[rustfmt::skip]
pub const PROVIDERS: &[Provider] = &[
    Provider { id: "openai", label: "OpenAI", base_url: "https://api.openai.com/v1", model: "gpt-4o-mini", key_env: Some("OPENAI_API_KEY") },
    Provider { id: "anthropic", label: "Anthropic (Claude)", base_url: "https://api.anthropic.com/v1", model: "claude-opus-5-5", key_env: Some("ANTHROPIC_API_KEY") },
    Provider { id: "ollama", label: "Ollama (local, no key)", base_url: "http://localhost:11434/v1", model: "llama3.2", key_env: None },
];

const OPENAI_HOST: &str = "api.openai.com";
const ANTHROPIC_HOST: &str = "api.anthropic.com";

impl Provider {
    pub fn find(id: &str) -> Option<&'static Self> {
        PROVIDERS.iter().find(|p| p.id == id)
    }

    pub fn profile(&self) -> Profile {
        let mut profile = Profile::default();
        profile.set("baseUrl", Some(json!(self.base_url)));
        profile.set("model", Some(json!(self.model)));
        profile
    }
}

fn host_of(url: &str) -> String {
    Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_lowercase)).unwrap_or_default()
}

/// Servers known to accept `stream_options`, for token counts while streaming.
pub fn reports_usage(url: &str) -> bool {
    [OPENAI_HOST, ANTHROPIC_HOST].contains(&host_of(url).as_str())
}

/// Local servers usually need no key, and http is fine there.
pub fn is_loopback(url: &str) -> bool {
    match Url::parse(url).ok().as_ref().and_then(Url::host) {
        Some(Host::Domain(name)) => name == "localhost" || name.ends_with(".localhost"),
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

pub fn claude_dir(profile: &Profile) -> PathBuf {
    let own = Some(profile.text("claudeDir").to_owned()).filter(|dir| !dir.is_empty());
    match own.or_else(|| env("CLAUDE_CONFIG_DIR")) {
        None => home().join(".claude"),
        Some(dir) if dir == "~" => home(),
        Some(dir) => dir.strip_prefix("~/").map_or_else(|| PathBuf::from(&dir), |rest| home().join(rest)),
    }
}

pub struct FoundKey {
    pub key: String,
    /// Where the key came from, for messages; never the key itself.
    pub source: String,
}

/// The key for a profile: its own, then $PROLLM_API_KEY, then the provider's usual
/// variable. Provider keys are only used for the provider's own host, so an OpenAI or
/// Anthropic key is never sent to some other server.
pub fn find_key(profile: &Profile) -> Option<FoundKey> {
    let found = |key: String, source: &str| Some(FoundKey { key, source: source.to_owned() });
    if !profile.text("apiKey").is_empty() {
        return found(profile.text("apiKey").to_owned(), "the profile");
    }
    if let Some(key) = env("PROLLM_API_KEY") {
        return found(key, "$PROLLM_API_KEY");
    }
    match host_of(profile.base_url()).as_str() {
        OPENAI_HOST => found(env("OPENAI_API_KEY")?, "$OPENAI_API_KEY"),
        ANTHROPIC_HOST => {
            if let Some(key) = env("ANTHROPIC_API_KEY") {
                return found(key, "$ANTHROPIC_API_KEY");
            }
            // The `env` block of Claude Code's settings. Its login (.credentials.json) is
            // deliberately not used: that is a subscription token, not an API key.
            let path = claude_dir(profile).join("settings.json");
            let settings: Value = serde_json::from_str(&fs::read_to_string(&path).ok()?).ok()?;
            let key = settings["env"]["ANTHROPIC_API_KEY"].as_str()?.trim();
            (!key.is_empty()).then(|| FoundKey { key: key.to_owned(), source: path.display().to_string() })
        }
        _ => None,
    }
}

pub fn missing_key_hint(profile: &Profile) -> String {
    let host = host_of(profile.base_url());
    let extra = match host.as_str() {
        OPENAI_HOST => ", or export OPENAI_API_KEY".to_owned(),
        ANTHROPIC_HOST => format!(
            ", export ANTHROPIC_API_KEY, or put it in {} under \"env\"",
            claude_dir(profile).join("settings.json").display()
        ),
        _ => String::new(),
    };
    format!(
        "no API key for {host}: run `prollm init`, set one with `prollm profile configure --api-key -`, export PROLLM_API_KEY{extra}"
    )
}

/// A ready-to-use profile from a key in the environment, for running before `prollm init`.
pub fn detect() -> Option<(&'static Provider, Profile, FoundKey)> {
    PROVIDERS.iter().filter(|p| p.key_env.is_some()).find_map(|provider| {
        let profile = provider.profile();
        let found = find_key(&profile)?;
        Some((provider, profile, found))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback() {
        for local in ["http://localhost:1/v1", "http://a.localhost", "http://127.0.0.9", "http://[::1]:80"] {
            assert!(is_loopback(local), "{local}");
        }
        for remote in ["http://localhost.evil.test", "http://127.0.0.1.evil.test", "http://10.0.0.1", "nope"] {
            assert!(!is_loopback(remote), "{remote}");
        }
    }

    #[test]
    fn hosts_are_compared_as_the_request_sees_them() {
        assert_eq!(host_of("https://API.openai.com:443/v1"), OPENAI_HOST);
        for other in [
            "https://api.openai.com.evil.test/v1",
            "https://api.openai.com@evil.test/v1",
            "https://evil.test/api.openai.com",
        ] {
            assert_ne!(host_of(other), OPENAI_HOST, "{other}");
        }
    }
}
