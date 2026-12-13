//! End-to-end tests: run the real binary against a throwaway config dir.

use assert_cmd::Command;
use predicates::prelude::*;
use tempfile::TempDir;

/// A command isolated from the user's real config and environment.
fn proai(config: &TempDir) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_proai"));
    cmd.env("PROAI_CONFIG_DIR", config.path())
        .env_remove("PROAI_API_KEY")
        .write_stdin(""); // stdin is not a TTY, so prompts must not be reached
    cmd
}

fn create(config: &TempDir, name: &str) -> Command {
    let mut cmd = proai(config);
    cmd.args([
        "profile",
        "create",
        "--name",
        name,
        "--system-prompt",
        "Be brief.",
    ])
    .env("PROAI_API_KEY", "sk-test-0123456789");
    cmd
}

#[test]
fn create_then_list_and_show() {
    let config = TempDir::new().unwrap();

    create(&config, "work")
        .assert()
        .success()
        .stdout(predicate::str::contains("Saved profile 'work'"));

    assert!(config.path().join("profiles.toml").exists());

    proai(&config)
        .args(["profile", "list"])
        .assert()
        .success()
        .stdout(predicate::str::contains("work"));

    proai(&config)
        .args(["profile", "show", "work"])
        .assert()
        .success()
        .stdout(predicate::str::contains("****6789"))
        .stdout(predicate::str::contains("Be brief."))
        .stdout(predicate::str::contains("sk-test-0123456789").not());
}

#[test]
fn duplicate_requires_force() {
    let config = TempDir::new().unwrap();
    create(&config, "work").assert().success();

    create(&config, "work")
        .assert()
        .failure()
        .stderr(predicate::str::contains("already exists"));

    create(&config, "work").arg("--force").assert().success();
}

#[test]
fn rejects_invalid_name() {
    let config = TempDir::new().unwrap();
    create(&config, "../evil")
        .assert()
        .failure()
        .stderr(predicate::str::contains("profile name"));
    assert!(!config.path().join("profiles.toml").exists());
}

#[test]
fn missing_values_without_tty_fail_instead_of_hanging() {
    let config = TempDir::new().unwrap();
    proai(&config)
        .args(["profile", "create"])
        .assert()
        .failure()
        .stderr(predicate::str::contains("--name is required"));
}

#[test]
fn delete_removes_profile() {
    let config = TempDir::new().unwrap();
    create(&config, "work").assert().success();

    proai(&config)
        .args(["profile", "delete", "work"])
        .assert()
        .failure()
        .stderr(predicate::str::contains("--yes"));

    proai(&config)
        .args(["profile", "delete", "work", "--yes"])
        .assert()
        .success();

    proai(&config)
        .args(["profile", "show", "work"])
        .assert()
        .failure()
        .stderr(predicate::str::contains("not found"));
}
