//! Saved chats, shared with the npm version: `conversations/<id>.json` in the config directory.

use std::fs;
use std::hash::{BuildHasher, Hasher};
use std::io::ErrorKind;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Map, Value, json};

use crate::config;

/// A conversation as it is in its file. What this version does not know is kept.
pub struct Conversation(Map<String, Value>);

fn dir() -> PathBuf {
    config::dir().join("conversations")
}

/// Ids become file names, so nothing else may get through: `20261213-7b6415`.
fn is_id(id: &str) -> bool {
    id.split_once('-').is_some_and(|(day, random)| {
        day.len() == 8
            && day.bytes().all(|b| b.is_ascii_digit())
            && random.len() == 6
            && random.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    })
}

fn path_of(id: &str) -> Result<PathBuf> {
    if !is_id(id) {
        bail!("\"{id}\" is not a chat id; see `prollm chat ls`");
    }
    Ok(dir().join(format!("{id}.json")))
}

/// The time as the npm version writes it: `2026-12-13T18:19:05.123Z`.
fn timestamp(since_1970: std::time::Duration) -> String {
    let (seconds, millis) = (since_1970.as_secs(), since_1970.subsec_millis());
    let (days, rest) = (seconds / 86_400, seconds % 86_400);
    // Counts in years that start in March, so that a leap day comes last.
    let days = days + 719_468;
    let (era, day) = (days / 146_097, days % 146_097);
    let year = (day - day / 1_460 + day / 36_524 - day / 146_096) / 365;
    let day = day - (365 * year + year / 4 - year / 100);
    let month = (5 * day + 2) / 153;
    let date = day - (153 * month + 2) / 5 + 1;
    let month = if month < 10 { month + 3 } else { month - 9 };
    let year = year + era * 400 + u64::from(month <= 2);
    let (hour, minute, second) = (rest / 3_600, rest / 60 % 60, rest % 60);
    format!("{year:04}-{month:02}-{date:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

fn now() -> String {
    timestamp(SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default())
}

impl Conversation {
    pub fn new(profile: Option<&str>, model: &str, system: &str) -> Self {
        let now = now();
        // Randomly seeded for every hasher; ids only have to differ, not to be secret.
        let random = std::hash::RandomState::new().build_hasher().finish() & 0xff_ffff;
        let id = format!("{}-{random:06x}", now[..10].replace('-', ""));
        let mut map = Map::new();
        if let Some(profile) = profile {
            map.insert("profile".into(), json!(profile));
        }
        map.insert("model".into(), json!(model));
        map.insert("systemPrompt".into(), json!(system));
        map.insert("id".into(), json!(id));
        map.insert("messages".into(), json!([]));
        map.insert("createdAt".into(), json!(now));
        map.insert("updatedAt".into(), json!(now));
        Self(map)
    }

    pub fn load(id: &str) -> Result<Self> {
        let path = path_of(id)?;
        let text = fs::read_to_string(&path).map_err(|e| match e.kind() {
            ErrorKind::NotFound => anyhow!("no chat with id {id}; see `prollm chat ls`"),
            _ => anyhow!("cannot read {}: {e}", path.display()),
        })?;
        let value: Value = serde_json::from_str(&text).unwrap_or_default();
        let text = |name: &str| value[name].is_string();
        let is_message =
            |m: &Value| matches!(m["role"].as_str(), Some("user" | "assistant")) && m["content"].is_string();
        let ok = value["id"] == id
            && text("model")
            && text("systemPrompt")
            && text("updatedAt")
            && (value["profile"].is_null() || text("profile"))
            && value["messages"].as_array().is_some_and(|list| list.iter().all(is_message));
        match value {
            Value::Object(map) if ok => Ok(Self(map)),
            _ => bail!("{} is damaged; delete it with `prollm chat rm {id}`", path.display()),
        }
    }

    pub fn save(&mut self) -> Result<()> {
        self.set("updatedAt", &now());
        let path = path_of(self.text("id"))?;
        config::write_private(&path, &format!("{:#}\n", Value::Object(self.0.clone())))
            .with_context(|| format!("cannot write {}", path.display()))
    }

    pub fn text(&self, name: &str) -> &str {
        self.0.get(name).and_then(Value::as_str).unwrap_or_default()
    }

    pub fn profile(&self) -> Option<&str> {
        self.0.get("profile").and_then(Value::as_str)
    }

    pub fn set(&mut self, name: &str, value: &str) {
        self.0.insert(name.to_owned(), json!(value));
    }

    pub fn messages(&self) -> &[Value] {
        self.0.get("messages").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default()
    }

    pub fn push(&mut self, role: &str, content: &str) {
        if let Some(list) = self.0.get_mut("messages").and_then(Value::as_array_mut) {
            list.push(json!({ "role": role, "content": content }));
        }
    }
}

pub fn saved_ids() -> Result<Vec<String>> {
    let entries = match fs::read_dir(dir()) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e).with_context(|| format!("cannot read {}", dir().display())),
    };
    let names = entries.filter_map(|entry| entry.ok()?.file_name().into_string().ok());
    Ok(names.filter_map(|name| name.strip_suffix(".json").filter(|id| is_id(id)).map(str::to_owned)).collect())
}

/// Every saved chat, most recently used first; damaged ones are left out.
pub fn list() -> Result<Vec<Conversation>> {
    let mut all: Vec<_> = saved_ids()?.iter().filter_map(|id| Conversation::load(id).ok()).collect();
    all.sort_by(|a, b| b.text("updatedAt").cmp(a.text("updatedAt")));
    Ok(all)
}

pub fn remove(id: &str) -> Result<()> {
    let path = path_of(id)?;
    fs::remove_file(&path).map_err(|e| match e.kind() {
        ErrorKind::NotFound => anyhow!("no chat with id {id}; see `prollm chat ls`"),
        _ => anyhow!("cannot delete {}: {e}", path.display()),
    })
}

/// The newest messages that fit in `limit` characters. Always starts with a message of the
/// user, as servers expect, and always includes the last one.
pub fn recent(messages: &[Value], limit: usize) -> &[Value] {
    let size = |m: &Value| m["content"].as_str().unwrap_or_default().chars().count();
    let Some(mut start) = messages.len().checked_sub(1) else {
        return messages;
    };
    let mut total = size(&messages[start]);
    for i in (0..start).rev() {
        total += size(&messages[i]);
        if total > limit {
            break;
        }
        if messages[i]["role"] == "user" {
            start = i;
        }
    }
    &messages[start..]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn times() {
        for (seconds, expected) in [
            (0, "1970-01-01T00:00:00.007Z"),
            (951_782_399, "2000-02-28T23:59:59.007Z"),
            (951_782_400, "2000-02-29T00:00:00.007Z"),
            (951_868_800, "2000-03-01T00:00:00.007Z"),
            (1_797_193_319, "2026-12-13T20:21:59.007Z"),
            (4_107_542_400, "2100-03-01T00:00:00.007Z"),
        ] {
            assert_eq!(timestamp(Duration::from_millis(seconds * 1000 + 7)), expected);
        }
    }

    #[test]
    fn ids() {
        assert!(is_id(Conversation::new(None, "m", "").text("id")));
        for bad in ["", "../config", "20261213-7b641", "20261213-7B6415", "2026121a-7b6415", "20261213-7b6415/.."] {
            assert!(!is_id(bad), "{bad}");
        }
    }

    #[test]
    fn old_messages_are_left_out_when_the_history_is_too_long() {
        let messages: Vec<Value> = ["aaaa", "bbbb", "cc", "dd", "ee"]
            .iter()
            .enumerate()
            .map(|(i, text)| json!({ "role": if i % 2 == 0 { "user" } else { "assistant" }, "content": text }))
            .collect();
        assert_eq!(recent(&messages, 100), &messages[..]);
        assert_eq!(recent(&messages, 10), &messages[2..]); // never starts with an answer
        assert_eq!(recent(&messages, 1), &messages[4..]); // the new message is always sent
        assert!(recent(&[], 1).is_empty());
    }
}
