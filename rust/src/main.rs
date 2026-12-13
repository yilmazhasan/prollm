use std::process::ExitCode;

fn main() -> ExitCode {
    match prollm::cli::run(std::env::args_os().skip(1).collect()) {
        Ok(code) => ExitCode::from(code),
        Err(err) => {
            // Messages can quote the server's response, so they are cleaned like answers.
            prollm::terminal::note_plain(&format!("prollm: {err:#}"));
            ExitCode::FAILURE
        }
    }
}
