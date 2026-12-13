//! Reads chat messages from the terminal, with a list of commands while a `/command` is typed:
//! arrows choose, Tab completes, Enter runs, Esc closes.

use std::borrow::Cow;
use std::fs::File;
use std::io::{self, IsTerminal, Write};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use anyhow::{Result, bail};
use rustyline::completion::Completer;
use rustyline::error::ReadlineError;
use rustyline::highlight::Highlighter;
use rustyline::hint::{Hint, Hinter};
use rustyline::history::MemHistory;
use rustyline::validate::{ValidationContext, ValidationResult, Validator};
use rustyline::{
    Behavior, Cmd, ConditionalEventHandler, Config, Context, Editor, Event, EventContext, EventHandler, Helper,
    KeyCode, KeyEvent, Modifiers, Movement, RepeatCount,
};

use crate::terminal::use_color;

pub struct SlashCommand {
    pub name: &'static str,
    /// Shown after the name, such as `[text]`.
    pub args: &'static str,
    pub description: &'static str,
}

impl SlashCommand {
    pub fn usage(&self) -> String {
        format!("/{} {}", self.name, self.args).trim_end().to_owned()
    }
}

/// The commands that fit what was typed; none once it can no longer be a command.
fn matching(line: &str, commands: &'static [SlashCommand]) -> Vec<&'static SlashCommand> {
    match line.strip_prefix('/') {
        Some(typed) if typed.chars().all(|c| c.is_ascii_alphabetic()) => {
            commands.iter().filter(|c| c.name.starts_with(&typed.to_lowercase())).collect()
        }
        _ => Vec::new(),
    }
}

const MARK: &str = "❯";

/// The rows to draw: at most `height`, always including the selected one.
fn rows(commands: &[&SlashCommand], selected: usize, width: usize, height: usize) -> String {
    let height = height.clamp(1, commands.len().max(1));
    let start = selected.saturating_sub(height / 2).min(commands.len().saturating_sub(height));
    let column = commands.iter().map(|c| c.usage().len()).max().unwrap_or_default();
    let mut out = String::new();
    for (i, command) in commands.iter().enumerate().skip(start).take(height) {
        let mark = if i == selected { MARK } else { " " };
        let row = format!("{mark} {:column$}  {}", command.usage(), command.description);
        out.push('\n');
        // A row that wraps would push the others down.
        out.extend(row.chars().take(width.saturating_sub(1).max(1)));
    }
    out
}

/// What the list looks like now; shared with the key handlers.
#[derive(Default)]
struct Menu {
    line: String,
    selected: usize,
    /// Closed with Esc, until the line is empty again.
    dismissed: bool,
    /// What Enter was pressed on.
    chosen: Option<&'static str>,
    width: usize,
    height: usize,
}

#[derive(Clone)]
struct Keys {
    commands: &'static [SlashCommand],
    menu: Arc<Mutex<Menu>>,
}

impl Keys {
    fn menu(&self) -> MutexGuard<'_, Menu> {
        self.menu.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The commands in the list for this line; empty when it is closed.
    fn open(&self, menu: &mut Menu, line: &str, at_end: bool) -> Vec<&'static SlashCommand> {
        if line.is_empty() {
            menu.dismissed = false;
        }
        if menu.line != line {
            line.clone_into(&mut menu.line);
            menu.selected = 0;
        }
        if menu.dismissed || !at_end { Vec::new() } else { matching(line, self.commands) }
    }
}

struct List(String);

impl Hint for List {
    fn display(&self) -> &str {
        &self.0
    }
    fn completion(&self) -> Option<&str> {
        None
    }
}

impl Hinter for Keys {
    type Hint = List;

    fn hint(&self, line: &str, pos: usize, _: &Context<'_>) -> Option<List> {
        let mut menu = self.menu();
        let found = self.open(&mut menu, line, pos == line.len());
        (!found.is_empty()).then(|| List(rows(&found, menu.selected, menu.width, menu.height)))
    }
}

impl Highlighter for Keys {
    fn highlight_hint<'h>(&self, hint: &'h str) -> Cow<'h, str> {
        if !use_color(&io::stdout()) && !use_color(&io::stderr()) {
            return Cow::Borrowed(hint);
        }
        let paint = |row: &str| match row {
            "" => String::new(),
            _ => format!("\x1b[{}m{row}\x1b[0m", if row.starts_with(MARK) { 36 } else { 2 }),
        };
        Cow::Owned(hint.split('\n').map(paint).collect::<Vec<_>>().join("\n"))
    }
}

impl Validator for Keys {
    /// A line that ends in `\` goes on.
    fn validate(&self, context: &mut ValidationContext) -> rustyline::Result<ValidationResult> {
        let goes_on = context.input().ends_with('\\');
        Ok(if goes_on { ValidationResult::Incomplete } else { ValidationResult::Valid(None) })
    }
}

impl Completer for Keys {
    type Candidate = String;
}
impl Helper for Keys {}

impl ConditionalEventHandler for Keys {
    fn handle(&self, event: &Event, _: RepeatCount, _: bool, context: &EventContext) -> Option<Cmd> {
        let KeyEvent(code, modifiers) = *event.get(0)?;
        let line = context.line();
        if modifiers == Modifiers::CTRL && code == KeyCode::Char('C') {
            // On a half-written message Ctrl+C only clears it.
            return (!line.is_empty()).then_some(Cmd::Kill(Movement::WholeBuffer));
        }
        let mut menu = self.menu();
        let found = self.open(&mut menu, line, context.pos() == line.len());
        let command = found.get(menu.selected)?;
        match code {
            KeyCode::Down | KeyCode::Char('N') => menu.selected = (menu.selected + 1) % found.len(),
            KeyCode::Up | KeyCode::Char('P') => menu.selected = (menu.selected + found.len() - 1) % found.len(),
            KeyCode::Esc => menu.dismissed = true,
            KeyCode::Tab => {
                let space = if command.args.is_empty() { "" } else { " " };
                menu.dismissed = space.is_empty();
                // What was typed is the start of the name, after the slash.
                return Some(Cmd::Insert(1, format!("{}{space}", &command.name[line.len() - 1..])));
            }
            KeyCode::Enter => {
                menu.chosen = Some(command.name);
                return Some(Cmd::AcceptLine);
            }
            _ => return None,
        }
        Some(Cmd::Repaint)
    }
}

pub struct Keyboard {
    editor: Editor<Keys, MemHistory>,
    keys: Keys,
}

impl Keyboard {
    /// Uses the keyboard even when stdin is a pipe: `cat notes.md | prollm chat`.
    pub fn open(commands: &'static [SlashCommand]) -> Result<Self> {
        let device = if cfg!(windows) { "CONIN$" } else { "/dev/tty" };
        if !io::stdin().is_terminal() && File::open(device).is_err() {
            bail!("chat needs an interactive terminal; for a single question use `prollm <prompt>`");
        }
        let config = Config::builder().behavior(Behavior::PreferTerm).keyseq_timeout(Some(300)).build();
        let mut editor = Editor::with_history(config, MemHistory::new())?;
        let keys = Keys { commands, menu: Arc::default() };
        editor.set_helper(Some(keys.clone()));
        for (code, modifiers) in [
            (KeyCode::Up, Modifiers::NONE),
            (KeyCode::Down, Modifiers::NONE),
            (KeyCode::Tab, Modifiers::NONE),
            (KeyCode::Enter, Modifiers::NONE),
            (KeyCode::Esc, Modifiers::NONE),
            (KeyCode::Char('P'), Modifiers::CTRL),
            (KeyCode::Char('N'), Modifiers::CTRL),
            (KeyCode::Char('C'), Modifiers::CTRL),
        ] {
            editor.bind_sequence(KeyEvent(code, modifiers), EventHandler::Conditional(Box::new(keys.clone())));
        }
        Ok(Self { editor, keys })
    }

    /// The next message, or `None` when the user wants to leave.
    pub fn read(&mut self) -> Result<Option<String>> {
        let (width, height) = self.editor.dimensions().unwrap_or((80, 24));
        *self.keys.menu() =
            Menu { width: width.into(), height: usize::from(height).saturating_sub(2), ..Menu::default() };
        let line = match self.editor.readline("> ") {
            Ok(line) => line,
            Err(ReadlineError::Eof | ReadlineError::Interrupted) => return Ok(None),
            Err(e) => return Err(e.into()),
        };
        let chosen = self.keys.menu().chosen.take().map(|name| format!("/{name}")).filter(|name| *name != line);
        let message = match chosen {
            Some(command) => {
                // Show what was run instead of the part that was typed.
                let _ = write!(io::stderr(), "\x1b[1A\r\x1b[K> {command}\n");
                command
            }
            None => line.replace("\\\n", "\n"),
        };
        if !message.trim().is_empty() {
            self.editor.add_history_entry(&message)?;
        }
        Ok(Some(message))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    static COMMANDS: &[SlashCommand] = &[
        SlashCommand { name: "help", args: "", description: "show help" },
        SlashCommand { name: "history", args: "", description: "show history" },
        SlashCommand { name: "model", args: "[name]", description: "change the model" },
    ];

    #[test]
    fn the_list_narrows_as_a_command_is_typed() {
        let names = |line: &str| matching(line, COMMANDS).iter().map(|c| c.name).collect::<Vec<_>>();
        assert_eq!(names("/"), ["help", "history", "model"]);
        assert_eq!(names("/H"), ["help", "history"]);
        for line in ["", "hi", "/x", "//", "/model gpt", "/etc/hosts", " /"] {
            assert!(names(line).is_empty(), "{line}");
        }
    }

    #[test]
    fn rows_fit_the_terminal_and_keep_the_selected_one_visible() {
        let all: Vec<_> = COMMANDS.iter().collect();
        assert!(rows(&all, 0, 80, 9).ends_with("\n  /model [name]  change the model"));
        assert_eq!(rows(&all, 2, 12, 1), "\n❯ /model [n");
        assert!(rows(&all, 1, 80, 2).contains("❯ /history"));
    }
}
