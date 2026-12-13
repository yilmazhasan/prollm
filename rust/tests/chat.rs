//! Whole conversations against a local fake server. They run in this process, with the messages
//! given as a list instead of typed, so everything is in one test: the config directory is an
//! environment variable.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::thread;

use prollm::chat::{Options, converse};
use serde_json::{Value, json};

type Sent = Arc<Mutex<Vec<Value>>>;

/// Answers with the number of the request; `fail` and `drop` in the last message do just that.
fn serve() -> (String, Sent) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    let sent = Sent::default();
    let log = sent.clone();
    thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut length = 0;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if let Some(value) = line.to_lowercase().strip_prefix("content-length: ") {
                    length = value.trim().parse().unwrap();
                }
                if line.trim().is_empty() {
                    break;
                }
            }
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            let body: Value = serde_json::from_slice(&body).unwrap();
            let last = body["messages"].as_array().unwrap().last().unwrap()["content"].clone();
            let number = {
                let mut log = log.lock().unwrap();
                log.push(body.clone());
                log.len()
            };
            let text = format!("answer {number}");
            let (status, kind, reply) = if last == "fail" {
                ("500 Oops", "application/json", json!({ "error": { "message": "broken" } }).to_string())
            } else if body["stream"] == true {
                let mut events = format!("data: {}\n\n", json!({ "choices": [{ "delta": { "content": text } }] }));
                if last != "drop" {
                    events += "data: [DONE]\n\n";
                }
                ("200 OK", "text/event-stream", events)
            } else {
                ("200 OK", "application/json", json!({ "choices": [{ "message": { "content": text } }] }).to_string())
            };
            let head = format!("HTTP/1.1 {status}\r\ncontent-type: {kind}\r\nconnection: close\r\n\r\n");
            stream.write_all((head + &reply).as_bytes()).unwrap();
        }
    });
    (url, sent)
}

fn chat(options: Options, lines: &[&str]) -> anyhow::Result<()> {
    let mut lines = lines.iter().map(|line| line.to_string());
    converse(&options, &mut || Ok(lines.next()))
}

#[test]
fn conversations() {
    let dir = tempfile::tempdir().unwrap();
    // SAFETY: the only test in this program, before it starts any thread.
    unsafe {
        std::env::set_var("PROLLM_CONFIG_DIR", dir.path());
        for name in ["PROLLM_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"] {
            std::env::remove_var(name);
        }
    }
    let (url, sent) = serve();
    let profiles = json!({
        "a": { "baseUrl": url, "model": "m1", "copy": false },
        "b": { "baseUrl": url, "model": "m2", "copy": false, "chatLimit": 15 },
    });
    std::fs::write(dir.path().join("config.json"), json!({ "default": "a", "profiles": profiles }).to_string())
        .unwrap();
    let chats = dir.path().join("conversations");
    let saved = || -> Vec<Value> {
        let files = std::fs::read_dir(&chats).map(|files| files.map(|f| f.unwrap().path()).collect()).unwrap_or(vec![]);
        files.iter().map(|path| serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()).collect()
    };
    let take = || -> Vec<Value> { std::mem::take(&mut *sent.lock().unwrap()) };
    let contents = |body: &Value| -> Vec<String> {
        body["messages"].as_array().unwrap().iter().map(|m| m["content"].as_str().unwrap().to_owned()).collect()
    };

    // Every message is sent with the history; one that fails leaves no trace, one that breaks off does.
    chat(Options { first: "one".into(), ..Options::default() }, &["", "fail", "drop", "two"]).unwrap();
    let requests = take();
    assert_eq!(requests.len(), 4);
    assert_eq!(contents(&requests[3]), ["one", "answer 1", "drop", "answer 3", "two"]);
    let first = saved().remove(0);
    assert_eq!(first["messages"].as_array().unwrap().len(), 6);
    assert_eq!((first["profile"].clone(), &first["model"]), (Value::Null, &json!("m1")));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&chats).unwrap().permissions().mode() & 0o777, 0o700);
        let file = chats.join(format!("{}.json", first["id"].as_str().unwrap()));
        assert_eq!(std::fs::metadata(file).unwrap().permissions().mode() & 0o777, 0o600);
    }

    // Resuming continues the same file; another profile brings its own model and limit.
    let resume = |profile: Option<&str>| Options {
        resume: Some(None),
        profile: profile.map(str::to_owned),
        ..Options::default()
    };
    chat(resume(None), &["three"]).unwrap();
    assert_eq!(contents(&take()[0]).len(), 7);
    chat(resume(Some("b")), &["four"]).unwrap();
    let request = take().remove(0);
    assert_eq!((&request["model"], contents(&request)), (&json!("m2"), vec!["four".to_owned()]));
    assert_eq!(saved().len(), 1);
    assert_eq!((&saved()[0]["profile"], saved()[0]["messages"].as_array().unwrap().len()), (&json!("b"), 10));

    // Slash commands, and messages that only look like them.
    let lines = [
        "/system Be brief.",
        "/model m9",
        "hi",
        "/new",
        "/system -",
        "/nope",
        "//nope",
        "/etc/hosts is what?",
        "/exit",
        "never",
    ];
    chat(Options { no_save: true, no_stream: true, ..Options::default() }, &lines).unwrap();
    let requests = take();
    assert!(requests.iter().all(|r| r["model"] == "m9" && r["stream"].is_null()));
    let sent: Vec<_> = requests.iter().map(contents).collect();
    assert_eq!(sent[0], ["Be brief.", "hi"]);
    assert_eq!(sent[1], ["/nope"]);
    assert_eq!((sent[2].len(), sent[2][2].as_str(), sent.len()), (3, "/etc/hosts is what?", 3));
    assert_eq!(saved().len(), 1);

    // A chat of the npm version keeps what this version does not know.
    let id = "20261213-7b6415";
    let mut old = json!({ "model": "m1", "systemPrompt": "S", "id": id, "messages": [{ "role": "user", "content": "q" }, { "role": "assistant", "content": "a" }],
        "createdAt": "2026-12-13T18:19:05.123Z", "updatedAt": "2026-12-13T18:19:05.123Z", "later": [1] });
    std::fs::write(chats.join(format!("{id}.json")), old.to_string()).unwrap();
    let by_id = |id: &str| Options { resume: Some(Some(id.to_owned())), ..Options::default() };
    chat(by_id(id), &["more"]).unwrap();
    assert_eq!(contents(&take()[0]), ["S", "q", "a", "more"]);
    let after = saved().into_iter().find(|c| c["id"] == id).unwrap();
    assert_eq!((&after["later"], after["messages"].as_array().unwrap().len()), (&json!([1]), 4));

    let error = |options: Options| chat(options, &[]).unwrap_err().to_string();
    assert!(error(by_id("../config")).contains("not a chat id"));
    assert!(error(by_id("20260101-000000")).contains("no chat with id"));
    old["messages"] = json!("x");
    std::fs::write(chats.join(format!("{id}.json")), old.to_string()).unwrap();
    assert!(error(by_id(id)).contains("damaged"));
}
