//! Runs the real program against a local fake server, with a throwaway config directory.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc::{Receiver, channel};
use std::thread;
use std::time::Duration;

use assert_cmd::Command;
use predicates::prelude::*;
use predicates::str::contains;
use serde_json::{Value, json};
use tempfile::TempDir;

struct Sent {
    path: String,
    auth: Option<String>,
    body: Value,
}

struct Server {
    url: String,
    sent: Receiver<Sent>,
}

/// A server that answers every request with `respond`.
fn serve(respond: impl Fn(&mut TcpStream) + Send + 'static) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    let (sender, sent) = channel();
    thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut lines = Vec::new();
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line.trim().is_empty() {
                    break;
                }
                lines.push(line.trim().to_owned());
            }
            let header = |name: &str| {
                lines.iter().find_map(|l| {
                    l.split_once(": ").filter(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.to_owned())
                })
            };
            let mut body = vec![0; header("content-length").unwrap().parse().unwrap()];
            reader.read_exact(&mut body).unwrap();
            let path = lines[0].split(' ').nth(1).unwrap().to_owned();
            let _ =
                sender.send(Sent { path, auth: header("authorization"), body: serde_json::from_slice(&body).unwrap() });
            respond(&mut stream);
        }
    });
    Server { url, sent }
}

fn reply(status: &str, kind: &str, body: &str) -> String {
    format!(
        "HTTP/1.1 {status}\r\ncontent-type: {kind}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
        body.len()
    )
}

/// A server that answers with one complete message.
fn answer(text: &str) -> Server {
    let body = json!({ "choices": [{ "message": { "content": text } }] }).to_string();
    serve(move |stream| stream.write_all(reply("200 OK", "application/json", &body).as_bytes()).unwrap())
}

fn delta(text: &str) -> String {
    format!("data: {}\n\n", json!({ "choices": [{ "delta": { "content": text } }] }))
}

/// A server that sends these bytes piece by piece as an event stream.
fn stream(pieces: Vec<Vec<u8>>, pause: u64) -> Server {
    serve(move |stream| {
        stream.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n").unwrap();
        for piece in &pieces {
            if stream.write_all(piece).is_err() {
                return;
            }
            thread::sleep(Duration::from_millis(pause));
        }
    })
}

const VARIABLES: [&str; 5] = ["PROLLM_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "NO_COLOR", "HTTP_PROXY"];

/// The program, kept away from the config, keys and desktop of whoever runs the tests.
fn prollm(dir: &TempDir) -> Command {
    let mut command = Command::cargo_bin("prollm").unwrap();
    for name in VARIABLES.iter().chain(&["DISPLAY", "WAYLAND_DISPLAY", "WSL_DISTRO_NAME"]) {
        command.env_remove(name);
    }
    command.env("PROLLM_CONFIG_DIR", dir.path()).env("CLAUDE_CONFIG_DIR", dir.path().join("claude"));
    command.timeout(Duration::from_secs(20)).write_stdin("");
    command
}

fn setup(server: &Server) -> TempDir {
    let dir = TempDir::new().unwrap();
    prollm(&dir)
        .args(["profile", "new", "test", "--api-key", "sk-1", "--model", "m", "--no-copy", "--base-url", &server.url])
        .assert()
        .success();
    dir
}

fn config(dir: &TempDir) -> Value {
    serde_json::from_str(&std::fs::read_to_string(dir.path().join("config.json")).unwrap()).unwrap()
}

#[test]
fn words_become_one_prompt_and_the_answer_is_printed() {
    let server = answer("Paris");
    let dir = setup(&server);
    prollm(&dir)
        .args(["What", "is", "the", "capital", "of", "France?"])
        .assert()
        .success()
        .stdout("Paris\n")
        .stderr("");
    let sent = server.sent.recv().unwrap();
    assert_eq!((sent.path.as_str(), sent.auth.as_deref()), ("/v1/chat/completions", Some("Bearer sk-1")));
    // Only what is set is sent.
    assert_eq!(
        sent.body,
        json!({ "model": "m", "messages": [{ "role": "user", "content": "What is the capital of France?" }] })
    );
}

#[test]
fn options_apply_to_one_prompt_and_end_at_its_first_word() {
    let server = answer("ok");
    let dir = setup(&server);
    prollm(&dir)
        .args(["-m", "other", "-s", "Be brief.", "--temperature", "0.5", "explain", "-m", "--help"])
        .write_stdin("some file\n")
        .assert()
        .success();
    let body = server.sent.recv().unwrap().body;
    assert_eq!((&body["model"], &body["temperature"]), (&json!("other"), &json!(0.5)));
    assert_eq!(body["messages"][0], json!({ "role": "system", "content": "Be brief." }));
    assert_eq!(body["messages"][1]["content"], "explain -m --help\n\nsome file");
    prollm(&dir).args(["--", "profile", "ls", "--", "x"]).assert().success();
    assert_eq!(server.sent.recv().unwrap().body["messages"][0]["content"], "profile ls -- x");
    prollm(&dir).args(["--nope", "hi"]).assert().code(1).stderr(contains("--nope"));
    prollm(&dir).args(["--temperature", "9", "hi"]).assert().code(1).stderr(contains("at most 2"));
    assert!(server.sent.try_recv().is_err());
}

#[test]
fn streams_when_asked_wherever_the_bytes_are_split() {
    let events = format!(": hi\r\n\r\n{}{}data: [DONE]\n\n", delta("çay "), delta("☕"));
    let server = stream(events.bytes().map(|b| vec![b]).collect(), 0);
    let dir = setup(&server);
    prollm(&dir).args(["--stream", "hi"]).assert().success().stdout("çay ☕\n");
    assert_eq!(server.sent.recv().unwrap().body["stream"], true);
    // A server that does not stream still works.
    let plain = answer("Paris");
    prollm(&setup(&plain)).args(["--stream", "hi"]).assert().success().stdout("Paris\n");
    // Piped output is not streamed by default.
    prollm(&setup(&plain)).arg("hi").assert().success();
    assert_eq!(plain.sent.iter().nth(1).unwrap().body["stream"], Value::Null);
}

#[test]
fn problems_while_streaming_are_reported() {
    let dropped = stream(vec![delta("Hi").into()], 0);
    prollm(&setup(&dropped))
        .args(["--stream", "hi"])
        .assert()
        .code(1)
        .stdout("Hi\n")
        .stderr(contains("before the answer was complete"));
    let failed = stream(vec![b"data: {\"error\":{\"message\":\"overloaded\"}}\n\n".to_vec()], 0);
    prollm(&setup(&failed)).args(["--stream", "hi"]).assert().code(1).stderr(contains("API error: overloaded"));
}

#[test]
fn the_timeout_limits_silence_not_the_length_of_the_answer() {
    let mut pieces = vec![delta("x").into_bytes(); 15];
    pieces.push(b"data: [DONE]\n\n".to_vec());
    let slow = stream(pieces, 100);
    let dir = setup(&slow);
    prollm(&dir).args(["profile", "configure", "--timeout", "1"]).assert().success();
    prollm(&dir).args(["--stream", "hi"]).assert().success().stdout("xxxxxxxxxxxxxxx\n");
    let silent = serve(|_| thread::sleep(Duration::from_secs(5)));
    let dir = setup(&silent);
    prollm(&dir).args(["profile", "configure", "--timeout", "1"]).assert().success();
    prollm(&dir).arg("hi").assert().code(1).stderr(contains("within 1s"));
}

#[test]
fn json_answers_are_formatted_or_checked() {
    let server = answer("```json\n{\"b\":1,\"a\":[2]}\n```");
    let dir = setup(&server);
    let pretty = "{\n  \"b\": 1,\n  \"a\": [\n    2\n  ]\n}\n";
    prollm(&dir).arg("hi").assert().success().stdout(pretty);
    prollm(&dir).args(["--stream", "hi"]).assert().success().stdout(pretty);
    prollm(&dir).args(["--raw", "hi"]).assert().success().stdout("```json\n{\"b\":1,\"a\":[2]}\n```\n");
    prollm(&dir).args(["--json", "hi"]).assert().success().stdout(pretty);
    let body = server.sent.iter().nth(3).unwrap().body;
    assert_eq!(body["response_format"], json!({ "type": "json_object" }));
    assert!(body["messages"][0]["content"].as_str().unwrap().contains("valid JSON"));
    prollm(&setup(&answer("Sure!")))
        .args(["-j", "hi"])
        .assert()
        .code(1)
        .stdout("Sure!\n")
        .stderr(contains("not valid JSON"));
}

#[test]
fn server_errors_are_explained() {
    let server = serve(|s| {
        s.write_all(reply("401 Unauthorized", "application/json", "{\"error\":{\"message\":\"Wrong key\"}}").as_bytes())
            .unwrap()
    });
    prollm(&setup(&server)).arg("hi").assert().code(1).stdout("").stderr("prollm: API error 401: Wrong key\n");
    let dir = TempDir::new().unwrap();
    prollm(&dir)
        .args(["init", "--provider", "custom", "--base-url", "http://127.0.0.1:1/v1", "--model", "m"])
        .assert()
        .success();
    prollm(&dir).arg("hi").assert().code(1).stderr(contains("could not reach http://127.0.0.1:1/v1"));
}

#[test]
fn environment_keys_only_go_to_their_own_provider() {
    let server = answer("ok");
    let dir = TempDir::new().unwrap();
    prollm(&dir).args(["init", "--provider", "custom", "--base-url", &server.url, "--model", "m"]).assert().success();
    let ask = |name: &str| {
        prollm(&dir).args(["--no-copy", "hi"]).env(name, "sk-env").assert().success();
        server.sent.recv().unwrap().auth
    };
    assert_eq!(ask("OPENAI_API_KEY"), None);
    assert_eq!(ask("ANTHROPIC_API_KEY"), None);
    assert_eq!(ask("PROLLM_API_KEY").as_deref(), Some("Bearer sk-env"));
    prollm(&dir).args(["profile", "configure", "--base-url", "https://remote.test/v1"]).assert().success();
    prollm(&dir)
        .arg("hi")
        .env("OPENAI_API_KEY", "sk-env")
        .assert()
        .code(1)
        .stderr(contains("no API key for remote.test"));
}

#[test]
fn a_key_is_not_passed_on_by_a_redirect() {
    let other = answer("ok");
    let location = other.url.clone();
    let server = serve(move |s| {
        let head = format!(
            "HTTP/1.1 307 Temporary Redirect\r\nlocation: {location}/chat/completions\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
        );
        s.write_all(head.as_bytes()).unwrap();
    });
    let _ = prollm(&setup(&server)).arg("hi").assert();
    assert_eq!(server.sent.recv().unwrap().auth.as_deref(), Some("Bearer sk-1"));
    for sent in other.sent.try_iter() {
        assert_eq!(sent.auth, None);
    }
}

#[test]
fn profiles_can_be_managed() {
    let dir = TempDir::new().unwrap();
    prollm(&dir).args(["profile", "ls"]).assert().success().stdout(contains("No profiles yet"));
    prollm(&dir)
        .args(["profile", "new", "a", "--api-key", "-", "--max-tokens", "50"])
        .write_stdin("sk-secret-key-123\n")
        .assert()
        .success();
    prollm(&dir).args(["p", "n", "b", "--model", "m2"]).assert().success();
    prollm(&dir).args(["profile", "new", "a", "--model", "x"]).assert().code(1).stderr(contains("already exists"));
    prollm(&dir)
        .args(["profile", "new", "../x", "--model", "x"])
        .assert()
        .code(1)
        .stderr(contains("invalid profile name"));
    prollm(&dir)
        .arg("profile")
        .assert()
        .success()
        .stdout(contains("a (default)").and(contains("sk-...-123")).and(contains("secret").not()));
    prollm(&dir).args(["profile", "configure", "b", "--system-prompt", "-x", "--copy", "--no-copy"]).assert().success();
    prollm(&dir).args(["profile", "set", "--default", "b"]).assert().success();
    prollm(&dir).args(["profile", "ls"]).assert().success().stdout(contains("\n* b  m2  https://api.openai.com/v1\n"));
    let saved = config(&dir);
    assert_eq!(
        (&saved["profiles"]["b"]["systemPrompt"], &saved["profiles"]["b"]["copy"]),
        (&json!("-x"), &json!(false))
    );
    assert_eq!(saved["profiles"]["a"]["maxTokens"].to_string(), "50");
    prollm(&dir).args(["profile", "configure", "a", "--max-tokens", ""]).assert().success();
    assert_eq!(config(&dir)["profiles"]["a"]["maxTokens"], Value::Null);
    prollm(&dir).args(["profile", "rm", "b"]).assert().success().stdout(contains("Default profile is now \"a\""));
    prollm(&dir).args(["-p", "nope", "hi"]).assert().code(1).stderr(contains("no profile named \"nope\" (have: a)"));
    prollm(&dir).args(["profile", "configure"]).assert().code(1).stderr(contains("interactive terminal"));
}

#[test]
fn init_saves_a_provider_without_copying_a_found_key() {
    let dir = TempDir::new().unwrap();
    prollm(&dir).args(["init", "--provider", "anthropic"]).env("ANTHROPIC_API_KEY", "sk-env").assert().success();
    let saved = config(&dir);
    assert_eq!((&saved["default"], &saved["profiles"]["anthropic"]["apiKey"]), (&json!("anthropic"), &json!("")));
    assert_eq!(saved["profiles"]["anthropic"]["model"], "claude-opus-5-5");
    prollm(&dir).args(["init", "--provider", "anthropic"]).assert().code(1).stderr(contains("already exists"));
    prollm(&dir)
        .args(["init", "--provider", "custom", "--model", "m"])
        .assert()
        .code(1)
        .stderr(contains("needs --base-url"));
    prollm(&dir).args(["init", "--provider", "nope"]).assert().code(1).stderr(contains("unknown provider"));
    prollm(&dir).arg("init").assert().code(1).stderr(contains("pass --provider"));
}

#[test]
fn a_config_of_the_npm_version_works_and_keeps_what_is_unknown_here() {
    let server = answer("ok");
    let dir = TempDir::new().unwrap();
    let mut saved = json!({
        "default": "z",
        "profiles": { "z": { "apiKey": "sk-1", "baseUrl": server.url, "copy": false, "chatLimit": 400000, "topP": 1.0 }, "a": {} },
        "later": { "x": 1 },
    });
    std::fs::write(dir.path().join("config.json"), saved.to_string()).unwrap();
    prollm(&dir).arg("hi").assert().success().stdout("ok\n");
    assert_eq!(server.sent.recv().unwrap().body["model"], "gpt-4o-mini");
    prollm(&dir).args(["profile", "configure", "z", "--model", "m"]).assert().success();
    let after = config(&dir);
    assert_eq!((&after["later"], &after["profiles"]["z"]["chatLimit"]), (&saved["later"], &json!(400000)));
    assert_eq!(after["profiles"].as_object().unwrap().keys().collect::<Vec<_>>(), ["z", "a"]);

    saved["profiles"]["z"]["baseUrl"] = json!(42);
    std::fs::write(dir.path().join("config.json"), saved.to_string()).unwrap();
    prollm(&dir)
        .arg("hi")
        .assert()
        .code(1)
        .stderr(contains("BASE_URL of profile \"z\"").and(contains("must be a string")));
    std::fs::write(dir.path().join("config.json"), "{oops").unwrap();
    prollm(&dir).args(["profile", "new", "x", "--model", "m"]).assert().code(1).stderr(contains("not valid JSON"));
    assert_eq!(std::fs::read_to_string(dir.path().join("config.json")).unwrap(), "{oops");
}

#[cfg(unix)]
#[test]
fn the_config_is_private_and_a_warning_says_so_when_it_is_not() {
    use std::os::unix::fs::PermissionsExt;
    let server = answer("ok");
    let dir = setup(&server);
    let path = dir.path().join("config.json");
    assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
    prollm(&dir).arg("hi").assert().success().stderr(contains("readable by other users"));
}

#[test]
fn tools_are_offered_and_calls_are_printed_as_json() {
    let message = json!({ "content": "Checking.", "tool_calls": [
        { "id": "c1", "type": "function", "function": { "name": "weather", "arguments": "{\"city\":\"Paris\"}" } },
        { "id": "c2", "type": "function", "function": { "name": "weather", "arguments": "{oops" } },
    ] });
    let body = json!({ "choices": [{ "message": message }] }).to_string();
    let server = serve(move |s| s.write_all(reply("200 OK", "application/json", &body).as_bytes()).unwrap());
    let dir = setup(&server);
    let file = dir.path().join("tools.json");
    std::fs::write(&file, json!([{ "name": "weather", "input_schema": { "type": "object" } }]).to_string()).unwrap();
    let file = file.to_str().unwrap();
    let run = prollm(&dir).args(["-t", file, "--tool-choice", "weather", "Weather", "in", "Paris?"]).assert().success();
    let run = run.stderr("Checking.\n");
    assert_eq!(
        serde_json::from_slice::<Value>(&run.get_output().stdout).unwrap(),
        json!([{ "id": "c1", "name": "weather", "arguments": { "city": "Paris" } }, { "id": "c2", "name": "weather", "arguments": "{oops" }])
    );
    let sent = server.sent.recv().unwrap().body;
    assert_eq!(
        sent["tools"],
        json!([{ "type": "function", "function": { "name": "weather", "parameters": { "type": "object" } } }])
    );
    assert_eq!(sent["tool_choice"], json!({ "type": "function", "function": { "name": "weather" } }));

    for (args, message) in [
        (vec!["--tools", "nope.json", "hi"], "no such file"),
        (vec!["--tool-choice", "auto", "hi"], "needs --tools"),
        (vec!["--tools", file, "--tool-choice", "x", "hi"], "have: weather"),
        (vec!["--tools", file, "--stream", "hi"], "cannot be combined"),
    ] {
        prollm(&dir).args(args).assert().code(1).stderr(contains(message));
    }
    assert!(server.sent.try_recv().is_err());
}

#[test]
fn a_schema_is_sent_and_the_reply_has_to_be_json() {
    let server = answer("{\"city\":\"Paris\"}");
    let dir = setup(&server);
    let file = dir.path().join("city.json");
    let schema = json!({ "type": "object", "properties": { "city": { "type": "string" } } });
    std::fs::write(&file, json!({ "name": "city", "schema": schema, "strict": true }).to_string()).unwrap();
    prollm(&dir)
        .args(["--schema", file.to_str().unwrap(), "hi"])
        .assert()
        .success()
        .stdout("{\n  \"city\": \"Paris\"\n}\n");
    let sent = server.sent.recv().unwrap().body;
    let expected = json!({ "name": "city", "schema": schema, "strict": true });
    assert_eq!(sent["response_format"], json!({ "type": "json_schema", "json_schema": expected }));
    assert!(sent["messages"][0]["content"].as_str().unwrap().contains("\"city\":{\"type\":\"string\"}"));
}

#[test]
fn saved_chats_are_listed_and_deleted_and_ids_cannot_reach_other_files() {
    let dir = setup(&answer("ok"));
    prollm(&dir).args(["chat", "ls"]).assert().success().stdout("No saved chats.\n");
    // As the npm version writes it.
    let chats = dir.path().join("conversations");
    std::fs::create_dir(&chats).unwrap();
    for (id, updated) in
        [("20261213-00000a", "2026-12-13T18:19:05.123Z"), ("20261212-00000b", "2026-12-14T08:00:00.000Z")]
    {
        let chat = json!({ "profile": "test", "model": "m", "systemPrompt": "", "id": id, "createdAt": updated, "updatedAt": updated,
            "messages": [{ "role": "user", "content": "first\n question" }, { "role": "assistant", "content": "x" }] });
        std::fs::write(chats.join(format!("{id}.json")), chat.to_string()).unwrap();
    }
    std::fs::write(chats.join("20261211-00000c.json"), "{").unwrap();
    prollm(&dir).args(["chat", "ls"]).assert().success().stdout(
        "20261212-00000b  2026-12-14 08:00  m  first question\n20261213-00000a  2026-12-13 18:19  m  first question\n",
    );
    for args in [["chat", "rm", "../config"], ["chat", "--resume", "../config"]] {
        // Without a keyboard the second one may already fail for that reason.
        prollm(&dir).args(args).assert().code(1);
    }
    prollm(&dir).args(["chat", "rm"]).assert().code(1).stderr(contains("or --all"));
    prollm(&dir).args(["chat", "rm", "20261213-00000a"]).assert().success().stdout("Deleted 1 chat.\n");
    prollm(&dir).args(["chat", "rm", "20261213-00000a"]).assert().code(1).stderr(contains("no chat with id"));
    prollm(&dir).args(["chat", "rm", "--all"]).assert().success().stdout("Deleted 2 chats.\n");
    assert!(dir.path().join("config.json").exists());
}

#[test]
fn without_a_prompt_there_is_help_and_without_a_key_advice() {
    let dir = TempDir::new().unwrap();
    prollm(&dir).assert().success().stdout(contains("Examples:"));
    prollm(&dir).arg("--version").assert().success().stdout(contains(env!("CARGO_PKG_VERSION")));
    prollm(&dir).arg("hi").assert().code(1).stderr(contains("prollm init"));
}
