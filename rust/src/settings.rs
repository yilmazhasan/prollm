//! What a profile can hold. One table drives the questions, the flags and the checks.
//! The keys are those of the npm version, which uses the same config file.

use anyhow::{Result, bail};
use serde_json::{Map, Value, json};
use url::Url;

pub const DEFAULT_BASE_URL: &str = "https://api.openai.com/v1";
pub const DEFAULT_MODEL: &str = "gpt-4o-mini";
pub const DEFAULT_TIMEOUT: f64 = 600.0;
/// Roughly 100,000 tokens of English.
pub const DEFAULT_CHAT_LIMIT: usize = 400_000;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Text,
    Secret,
    Number,
    Bool,
}

pub struct Setting {
    /// Name in the config file.
    pub key: &'static str,
    /// Name on the command line, after `--`.
    pub flag: &'static str,
    pub label: &'static str,
    pub kind: Kind,
    pub description: &'static str,
    /// Advanced settings are only asked after answering yes to "more?".
    pub advanced: bool,
    pub required: bool,
    pub integer: bool,
    pub min: f64,
    pub max: f64,
    /// Shown instead of a blank value.
    pub empty: &'static str,
}

const BASE: Setting = Setting {
    key: "",
    flag: "",
    label: "",
    kind: Kind::Text,
    description: "",
    advanced: true,
    required: false,
    integer: false,
    min: f64::NEG_INFINITY,
    max: f64::INFINITY,
    empty: "(none)",
};
const NUMBER: Setting = Setting { kind: Kind::Number, empty: "(API default)", ..BASE };
const BOOL: Setting = Setting { kind: Kind::Bool, ..BASE };

#[rustfmt::skip]
pub const SETTINGS: &[Setting] = &[
    Setting { key: "apiKey", flag: "api-key", label: "API_KEY", kind: Kind::Secret, advanced: false, description: "API key, or - to read it from stdin", ..BASE },
    Setting { key: "systemPrompt", flag: "system-prompt", label: "SYSTEM_PROMPT", advanced: false, description: "system prompt sent with every request", ..BASE },
    Setting { key: "baseUrl", flag: "base-url", label: "BASE_URL", advanced: false, required: true, description: "API base URL", ..BASE },
    Setting { key: "model", flag: "model", label: "MODEL", required: true, description: "model name", ..BASE },
    Setting { key: "temperature", flag: "temperature", label: "TEMPERATURE", min: 0.0, max: 2.0, description: "sampling temperature, 0-2", ..NUMBER },
    Setting { key: "topP", flag: "top-p", label: "TOP_P", min: 0.0, max: 1.0, description: "nucleus sampling, 0-1", ..NUMBER },
    Setting { key: "maxTokens", flag: "max-tokens", label: "MAX_TOKENS", integer: true, min: 1.0, description: "maximum tokens in the response", ..NUMBER },
    Setting { key: "timeout", flag: "timeout", label: "TIMEOUT", min: 1.0, empty: "600s", description: "seconds to wait without receiving anything (default 600)", ..NUMBER },
    Setting { key: "chatLimit", flag: "chat-limit", label: "CHAT_LIMIT", integer: true, min: 1.0, empty: "400000 characters", description: "characters of history sent in a chat (default 400000)", ..NUMBER },
    Setting { key: "copy", flag: "copy", label: "COPY_TO_CLIPBOARD", description: "copy each response to the clipboard", ..BOOL },
    Setting { key: "stream", flag: "stream", label: "STREAM", description: "show answers as they are written (in a terminal)", ..BOOL },
    Setting { key: "formatJson", flag: "format-json", label: "FORMAT_JSON", description: "pretty-print responses that are JSON", ..BOOL },
    Setting { key: "claudeDir", flag: "claude-dir", label: "CLAUDE_DIR", empty: "(auto: $CLAUDE_CONFIG_DIR or ~/.claude)", description: "Claude config dir whose settings.json holds ANTHROPIC_API_KEY (api.anthropic.com only)", ..BASE },
];

pub fn setting(key: &str) -> &'static Setting {
    SETTINGS.iter().find(|s| s.key == key).expect("a known setting")
}

impl Setting {
    /// Checks and converts text. `None` means "unset", for a blank number.
    pub fn parse(&self, raw: &str) -> Result<Option<Value>> {
        let text = raw.trim();
        let label = self.label;
        if self.kind == Kind::Number {
            if text.is_empty() {
                return Ok(None);
            }
            let Some(n) = text.parse::<f64>().ok().filter(|n| n.is_finite()) else {
                bail!("{label} must be a number");
            };
            if self.integer && n.fract() != 0.0 {
                bail!("{label} must be a whole number");
            }
            if n < self.min {
                bail!("{label} must be at least {}", self.min);
            }
            if n > self.max {
                bail!("{label} must be at most {}", self.max);
            }
            // Servers reject `50.0` where they expect a whole number.
            let whole = n.fract() == 0.0 && n.abs() < 9e15;
            return Ok(Some(if whole { json!(n as i64) } else { json!(n) }));
        }
        if self.required && text.is_empty() {
            bail!("{label} cannot be empty");
        }
        if self.key == "baseUrl" {
            let ok = Url::parse(text).is_ok_and(|u| matches!(u.scheme(), "http" | "https") && u.has_host());
            if !ok {
                bail!("{label} must be an http(s) URL");
            }
            return Ok(Some(json!(text.trim_end_matches('/'))));
        }
        // Keep the system prompt's own whitespace; trim everything else.
        Ok(Some(json!(if self.key == "systemPrompt" { raw } else { text })))
    }

    /// Checks the type of a value from the config file.
    pub fn accepts(&self, value: &Value) -> bool {
        match self.kind {
            Kind::Text | Kind::Secret => value.is_string(),
            Kind::Number => value.is_number(),
            Kind::Bool => value.is_boolean(),
        }
    }

    pub fn type_name(&self) -> &'static str {
        match self.kind {
            Kind::Text | Kind::Secret => "string",
            Kind::Number => "number",
            Kind::Bool => "boolean",
        }
    }
}

/// A profile as it is in the config file. Settings this version does not know are kept.
#[derive(Clone, PartialEq)]
pub struct Profile(pub Map<String, Value>);

impl Default for Profile {
    fn default() -> Self {
        let Value::Object(map) = json!({
            "apiKey": "", "systemPrompt": "", "baseUrl": DEFAULT_BASE_URL, "model": DEFAULT_MODEL,
            "copy": true, "stream": true, "formatJson": true, "claudeDir": "",
        }) else {
            unreachable!()
        };
        Self(map)
    }
}

impl Profile {
    pub fn text(&self, key: &str) -> &str {
        self.0.get(key).and_then(Value::as_str).unwrap_or_default()
    }

    pub fn flag(&self, key: &str) -> bool {
        self.0.get(key).and_then(Value::as_bool).unwrap_or_default()
    }

    pub fn number(&self, key: &str) -> Option<&Value> {
        self.0.get(key).filter(|v| v.is_number())
    }

    pub fn set(&mut self, key: &str, value: Option<Value>) {
        match value {
            Some(value) => self.0.insert(key.to_owned(), value),
            None => self.0.shift_remove(key),
        };
    }

    pub fn base_url(&self) -> &str {
        self.text("baseUrl").trim_end_matches('/')
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(key: &str, raw: &str) -> Result<Option<Value>, String> {
        setting(key).parse(raw).map_err(|e| e.to_string())
    }

    #[test]
    fn numbers_are_checked_and_blank_means_unset() {
        assert_eq!(parse("temperature", "0.7"), Ok(Some(json!(0.7))));
        assert_eq!(parse("temperature", " "), Ok(None));
        assert_eq!(parse("maxTokens", "50").unwrap().unwrap().to_string(), "50");
        assert_eq!(parse("temperature", "3").unwrap_err(), "TEMPERATURE must be at most 2");
        assert_eq!(parse("maxTokens", "1.5").unwrap_err(), "MAX_TOKENS must be a whole number");
        for bad in ["hot", "nan", "inf"] {
            assert_eq!(parse("topP", bad).unwrap_err(), "TOP_P must be a number");
        }
    }

    #[test]
    fn base_url_must_be_http_and_loses_trailing_slashes() {
        assert_eq!(parse("baseUrl", "http://localhost:1/v1//"), Ok(Some(json!("http://localhost:1/v1"))));
        for bad in ["localhost", "ftp://a.test", "file:///etc"] {
            assert!(parse("baseUrl", bad).is_err(), "{bad}");
        }
        assert_eq!(parse("baseUrl", "").unwrap_err(), "BASE_URL cannot be empty");
    }
}
