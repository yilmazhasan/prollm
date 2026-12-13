//! Everything around the answer: notes, the spinner, piped input and the clipboard.

use std::io::{self, ErrorKind, IsTerminal, Read, Write};
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, Sender};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use anyhow::{Result, bail};

use crate::config::env;
use crate::output::clean;

pub fn use_color(stream: &impl IsTerminal) -> bool {
    stream.is_terminal() && env("NO_COLOR").is_none()
}

/// Writes to stdout. `prollm ... | head` closes the pipe early; that is not an error.
pub fn print(text: &str) {
    let mut out = io::stdout().lock();
    if let Err(e) = out.write_all(text.as_bytes()).and_then(|()| out.flush()) {
        std::process::exit(if e.kind() == ErrorKind::BrokenPipe { 0 } else { 1 });
    }
}

/// Writes a line to stderr, dimmed in a terminal.
pub fn note(text: &str) {
    if use_color(&io::stderr()) {
        let _ = writeln!(io::stderr(), "\x1b[2m{}\x1b[0m", clean(text));
    } else {
        note_plain(text);
    }
}

pub fn note_plain(text: &str) {
    let text = if io::stderr().is_terminal() { clean(text) } else { text.to_owned() };
    let _ = writeln!(io::stderr(), "{text}");
}

/// Turns until it is stopped or dropped; only in a terminal.
pub struct Spinner(Option<(Sender<()>, JoinHandle<()>)>);

impl Spinner {
    pub fn start() -> Self {
        if !io::stderr().is_terminal() {
            return Self(None);
        }
        let (stop, stopped) = mpsc::channel::<()>();
        let thread = thread::spawn(move || {
            for frame in "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏".chars().cycle() {
                let _ = write!(io::stderr(), "\r{frame} ");
                if !matches!(stopped.recv_timeout(Duration::from_millis(80)), Err(mpsc::RecvTimeoutError::Timeout)) {
                    break;
                }
            }
            let _ = write!(io::stderr(), "\r\x1b[K");
        });
        Self(Some((stop, thread)))
    }

    pub fn stop(&mut self) {
        if let Some((stop, thread)) = self.0.take() {
            drop(stop);
            let _ = thread.join();
        }
    }
}

impl Drop for Spinner {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Only a pipe or a file counts as input. Waiting on any other stdin could take forever,
/// for example under a task runner that leaves it open but never writes to it.
#[cfg(unix)]
fn has_piped_input() -> bool {
    use std::os::fd::AsFd;
    use std::os::unix::fs::FileTypeExt;
    let file = io::stdin().as_fd().try_clone_to_owned().map(std::fs::File::from);
    file.and_then(|f| f.metadata()).is_ok_and(|m| m.file_type().is_fifo() || m.is_file())
}

#[cfg(not(unix))]
fn has_piped_input() -> bool {
    !io::stdin().is_terminal()
}

pub fn piped_input() -> Result<String> {
    if has_piped_input() { read_stdin() } else { Ok(String::new()) }
}

pub fn read_stdin() -> Result<String> {
    let mut bytes = Vec::new();
    io::stdin().lock().read_to_end(&mut bytes)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// The programs that can set the clipboard here, best first.
fn clipboard_programs() -> Vec<Vec<&'static str>> {
    if cfg!(target_os = "macos") {
        return vec![vec!["pbcopy"]];
    }
    let windows = vec![
        "powershell.exe",
        "-NoProfile",
        "-Command",
        "[Console]::InputEncoding = [Text.UTF8Encoding]::new($false); Set-Clipboard -Value ([Console]::In.ReadToEnd())",
    ];
    if cfg!(windows) {
        return vec![windows];
    }
    let mut programs = Vec::new();
    if env("WAYLAND_DISPLAY").is_some() {
        programs.push(vec!["wl-copy"]);
    }
    if env("DISPLAY").is_some() {
        programs.push(vec!["xclip", "-selection", "clipboard"]);
        programs.push(vec!["xsel", "--clipboard", "--input"]);
    }
    if env("WSL_DISTRO_NAME").is_some() {
        programs.push(windows);
    }
    programs
}

pub fn copy(text: &str) {
    match try_copy(text) {
        Ok(()) if io::stderr().is_terminal() => note("(copied to clipboard)"),
        Ok(()) => {}
        Err(e) => note(&format!("(not copied to clipboard: {e})")),
    }
}

fn try_copy(text: &str) -> Result<()> {
    let programs = clipboard_programs();
    if programs.is_empty() {
        bail!("no desktop session");
    }
    for program in &programs {
        // The output goes nowhere: xclip and wl-copy stay in the background and would keep a pipe open.
        let child = Command::new(program[0])
            .args(&program[1..])
            .env("LC_CTYPE", "UTF-8") // pbcopy would otherwise guess the encoding
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        let Ok(mut child) = child else { continue };
        let written = child.stdin.take().is_some_and(|mut stdin| stdin.write_all(text.as_bytes()).is_ok());
        if child.wait()?.success() && written {
            return Ok(());
        }
    }
    let names: Vec<_> = programs.iter().map(|p| p[0]).collect();
    bail!("{} not found or not working", names.join(", "));
}
