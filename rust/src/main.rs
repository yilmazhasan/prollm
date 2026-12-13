use std::process::ExitCode;

use clap::Parser;
use proai::cli::Cli;

fn main() -> ExitCode {
    let cli = Cli::parse();
    match proai::run(cli) {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            // `{:#}` prints the full anyhow context chain on one line.
            eprintln!("error: {err:#}");
            ExitCode::FAILURE
        }
    }
}
