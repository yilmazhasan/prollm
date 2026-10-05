## Debugging

**1. Run without installing.** Everything after `--` goes to your program, not to cargo:

```sh
cargo run -- profile create
cargo run -- profile show work
```

**2. Use a throwaway config dir** so you don't clutter your real profiles:

```sh
MYCLI_CONFIG_DIR=/tmp/mycli-dev cargo run -- profile create
cat /tmp/mycli-dev/profiles.toml
```

**3. Print debugging.** `dbg!` prints the file, line and value to stderr and returns the value, so you can wrap expressions:

```rust
let file = dbg!(store.load()?);
```

Because of the custom `Debug` impl, `dbg!` on a `Profile` shows the masked key, not the real one.

**4. Backtraces on panics:**

```sh
RUST_BACKTRACE=1 cargo run -- profile list
```

**5. Tests.** Run one test and see its `println!` output:

```sh
cargo test                                   # everything
cargo test masks_api_key                     # by name (substring match)
cargo test --test cli -- --nocapture         # integration tests, show output
```

**6. Step-through debugger (VS Code).** Install the **CodeLLDB** extension and add `.vscode/launch.json`:

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "type": "lldb",
      "request": "launch",
      "name": "Debug mycli create",
      "cargo": { "args": ["build", "--bin=mycli"] },
      "args": ["profile", "create"],
      "env": { "MYCLI_CONFIG_DIR": "/tmp/mycli-dev" },
      "terminal": "integrated"
    }
  ]
}
```

`"terminal": "integrated"` matters. Without it, stdin isn't a terminal, so the CLI will refuse to prompt and exit with `--name is required…`. Set breakpoints by clicking the gutter, then press F5. RustRover and other JetBrains IDEs have this built in: click the ▶ next to `fn main`, then choose Debug.

**7. Lints before you commit:**

```sh
cargo clippy --all-targets
cargo fmt
```

## Installing

The standard way builds an optimized binary and puts it in `~/.cargo/bin`:

```sh
cd mycli
cargo install --path .
mycli --help
```

If you see `command not found`, `~/.cargo/bin` isn't on your PATH. Add this to `~/.bashrc` or `~/.zshrc`, then open a new shell:

```sh
export PATH="$HOME/.cargo/bin:$PATH"
```

After code changes, reinstall with `cargo install --path . --force`. Remove it with `cargo uninstall mycli`.

If you'd rather copy the binary yourself, `cargo build` (debug) is slow and large. Build in release mode for installing:

```sh
cargo build --release
install -m 755 target/release/mycli ~/.local/bin/mycli          # just you
sudo install -m 755 target/release/mycli /usr/local/bin/mycli   # all users
```

`~/.local/bin` also needs to be on your PATH. Most modern distros add it automatically.

To make the release binary smaller, you can add this to `Cargo.toml`:

```toml
[profile.release]
strip = true
lto = true
```