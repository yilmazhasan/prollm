//! Answers on their way to the terminal: cleaned, formatted, or printed piece by piece.

use std::fmt::Write;

use serde_json::Value;

#[derive(Default)]
enum State {
    #[default]
    Text,
    /// After a `\r`, which is only kept as part of `\r\n`.
    Return,
    Escape,
    /// `ESC [ ...`, ends with a letter.
    Control,
    /// `ESC ] ...` and the like, end with BEL or `ESC \`.
    String,
    StringEscape,
}

/// Removes escape sequences and control characters, keeping newlines and tabs, also when a
/// sequence is split over several pieces. Answers are untrusted: printed raw they could
/// rewrite the screen, change the title or set the clipboard.
#[derive(Default)]
pub struct Cleaner(State);

impl Cleaner {
    pub fn feed(&mut self, text: &str) -> String {
        let mut out = String::with_capacity(text.len());
        for c in text.chars() {
            self.step(c, &mut out);
        }
        out
    }

    fn step(&mut self, c: char, out: &mut String) {
        self.0 = match (&self.0, c) {
            (State::String, '\x07') => State::Text,
            (State::String, '\x1b') => State::StringEscape,
            (State::String, _) => State::String,
            (State::StringEscape, '\\') => State::Text,
            (State::StringEscape | State::Escape, '[') => State::Control,
            (State::StringEscape | State::Escape, ']' | 'P' | 'X' | '^' | '_') => State::String,
            (State::StringEscape | State::Escape, '\x1b') => State::Escape,
            (State::StringEscape | State::Escape, c) if c != '\n' => State::Text,
            (State::Control, ' '..='?') => State::Control,
            (State::Control, '@'..='~') => State::Text,
            // Anything else is not part of a sequence.
            (_, '\x1b') => State::Escape,
            (_, '\u{9b}') => State::Control,
            (_, '\r') => State::Return,
            (_, c) => {
                if matches!(c, '\n' | '\t') || !c.is_control() {
                    out.push(c);
                }
                State::Text
            }
        };
    }
}

pub fn clean(text: &str) -> String {
    Cleaner::default().feed(text)
}

/// Finds JSON in an answer: all of it, or the inside of a single code fence. Without
/// `any` only objects and arrays count, so answers like `42` stay text.
pub fn find_json(text: &str, any: bool) -> Option<Value> {
    let text = text.trim();
    let inner = fenced(text).unwrap_or(text).trim();
    if !any && !inner.starts_with(['{', '[']) {
        return None;
    }
    serde_json::from_str(inner).ok()
}

fn fenced(text: &str) -> Option<&str> {
    let (info, rest) = text.strip_prefix("```")?.split_once('\n')?;
    let info = info.trim();
    (info.is_empty() || info.eq_ignore_ascii_case("json")).then(|| rest.strip_suffix("```")).flatten()
}

/// Pretty-prints JSON, with colors for a terminal.
pub fn pretty(value: &Value, color: bool) -> String {
    let mut out = String::new();
    write_value(&mut out, value, 0, color);
    out
}

fn paint(out: &mut String, code: u8, text: &str, color: bool) {
    let _ = if color { write!(out, "\x1b[{code}m{text}\x1b[0m") } else { write!(out, "{text}") };
}

fn write_value(out: &mut String, value: &Value, depth: usize, color: bool) {
    let line = |out: &mut String, depth: usize| {
        out.push('\n');
        out.push_str(&"  ".repeat(depth));
    };
    // JSON escapes most control characters, but not all.
    let text = |s: &str| Value::from(s).to_string().replace(|c: char| c.is_control(), "");
    match value {
        Value::Object(map) if !map.is_empty() => {
            out.push('{');
            for (i, (key, value)) in map.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                line(out, depth + 1);
                paint(out, 36, &text(key), color);
                out.push_str(": ");
                write_value(out, value, depth + 1, color);
            }
            line(out, depth);
            out.push('}');
        }
        Value::Array(list) if !list.is_empty() => {
            out.push('[');
            for (i, value) in list.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                line(out, depth + 1);
                write_value(out, value, depth + 1, color);
            }
            line(out, depth);
            out.push(']');
        }
        Value::String(s) => paint(out, 32, &text(s), color),
        Value::Number(_) => paint(out, 33, &value.to_string(), color),
        Value::Bool(_) | Value::Null => paint(out, 35, &value.to_string(), color),
        Value::Object(_) | Value::Array(_) => out.push_str(&value.to_string()),
    }
}

/// Text that may still turn out to be JSON, bare or in a code fence.
fn maybe_json(text: &str) -> bool {
    if text.starts_with(['{', '[']) {
        return true;
    }
    match text.strip_prefix("```") {
        Some(rest) => match rest.split_once('\n') {
            Some((info, _)) => info.trim().is_empty() || info.trim().eq_ignore_ascii_case("json"),
            None => "json".starts_with(&rest.trim().to_lowercase()),
        },
        None => "```".starts_with(text),
    }
}

/// Prints an answer piece by piece.
pub struct Printer<W: FnMut(&str)> {
    write: W,
    cleaner: Option<Cleaner>,
    hold_json: bool,
    pending: String,
    /// True once anything was printed; until then the caller can still print the answer itself.
    pub started: bool,
}

impl<W: FnMut(&str)> Printer<W> {
    /// `for_terminal` removes escape sequences; `hold_json` holds back an answer that looks
    /// like JSON, so it can be formatted when it is complete.
    pub fn new(write: W, for_terminal: bool, hold_json: bool) -> Self {
        Self { write, cleaner: for_terminal.then(Cleaner::default), hold_json, pending: String::new(), started: false }
    }

    pub fn push(&mut self, text: &str) {
        self.pending.push_str(text);
        if !self.started {
            self.pending = self.pending.trim_start().to_owned();
            if self.pending.is_empty() || (self.hold_json && maybe_json(&self.pending)) {
                return;
            }
        }
        // Whitespace at the end waits, so the answer ends in exactly one newline.
        let rest = self.pending.split_off(self.pending.trim_end().len());
        let ready = std::mem::replace(&mut self.pending, rest);
        self.emit(&ready);
    }

    /// Ends the line, if anything was printed.
    pub fn end(&mut self) {
        if self.started {
            (self.write)("\n");
        }
    }

    fn emit(&mut self, text: &str) {
        let text = match &mut self.cleaner {
            Some(cleaner) => cleaner.feed(text),
            None => text.to_owned(),
        };
        if !text.is_empty() {
            self.started = true;
            (self.write)(&text);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EVIL: &str = "ok\x1b]52;c;ZXZpbA==\x07 \x1b[2J\x1b]0;title\x1b\\done\r\nnext\x07\tend\u{9b}31m!";
    const CLEAN: &str = "ok done\nnext\tend!";

    fn print(pieces: &[&str], for_terminal: bool, hold_json: bool) -> (String, bool) {
        let mut out = String::new();
        let mut printer = Printer::new(|t: &str| out.push_str(t), for_terminal, hold_json);
        pieces.iter().for_each(|piece| printer.push(piece));
        printer.end();
        let started = printer.started;
        (out, started)
    }

    #[test]
    fn escape_sequences_are_removed_however_they_are_split() {
        assert_eq!(clean(EVIL), CLEAN);
        assert_eq!(clean("\x1b]0;a\x1b]0;b\x07c \x1b\x1b[2Jd \x1b[3\nm"), "c d \nm");
        let chars: Vec<String> = EVIL.chars().map(String::from).collect();
        let pieces: Vec<&str> = chars.iter().map(String::as_str).collect();
        assert_eq!(print(&pieces, true, true).0, format!("{CLEAN}\n"));
        assert_eq!(print(&pieces, false, true).0, format!("{EVIL}\n"));
    }

    #[test]
    fn text_is_printed_as_it_comes() {
        assert_eq!(print(&["\n Hel", "lo \n", "\nworld", "\n\n"], true, true), ("Hello \n\nworld\n".into(), true));
        assert_eq!(print(&["", " "], true, true), (String::new(), false));
    }

    #[test]
    fn possible_json_is_held_back_and_other_code_is_not() {
        for pieces in [["{\"a\"", ":1}"], ["`", "``json\n[1]\n```"], ["```\n", "{}\n```"]] {
            assert_eq!(print(&pieces, true, true), (String::new(), false), "{pieces:?}");
        }
        assert_eq!(print(&["``", "`js\nlet a"], true, true).0, "```js\nlet a\n");
        assert_eq!(print(&["`ls` lists"], true, true).0, "`ls` lists\n");
        assert_eq!(print(&["{\"a\":1}"], true, false).0, "{\"a\":1}\n");
    }

    #[test]
    fn json_is_found_and_formatted() {
        let found = find_json("```json\n{\"b\":[1,true],\"a\":{}}\n```\n", false).unwrap();
        assert_eq!(pretty(&found, false), "{\n  \"b\": [\n    1,\n    true\n  ],\n  \"a\": {}\n}");
        assert!(pretty(&found, true).contains("\x1b[36m\"b\"\x1b[0m: ["));
        for text in ["Paris", "42", "\"Paris\"", "{no}", "Here: {\"a\":1}", "```js\n{}\n```"] {
            assert_eq!(find_json(text, false), None, "{text}");
        }
        assert_eq!(find_json("42", true), Some(42.into()));
        // Large numbers keep all their digits, and strings cannot smuggle in control characters.
        assert_eq!(
            pretty(&find_json("[12345678901234567890123]", false).unwrap(), false),
            "[\n  12345678901234567890123\n]"
        );
        assert_eq!(pretty(&Value::from("a\u{9b}2J\x1b[2J"), false), "\"a2J\\u001b[2J\"");
    }
}
