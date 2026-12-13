pub mod cli;
pub mod commands;
pub mod profile;
pub mod store;

use cli::{Cli, Command, ProfileCommand};
use store::Store;

/// Entry point used by `main`; kept in the library so it is testable.
pub fn run(cli: Cli) -> anyhow::Result<()> {
    let config_dir = match cli.config_dir {
        Some(dir) => dir,
        None => store::default_config_dir()?,
    };
    let store = Store::new(config_dir);

    match cli.command {
        Command::Profile(cmd) => match cmd {
            ProfileCommand::Create(args) => commands::create(&store, args),
            ProfileCommand::List => commands::list(&store),
            ProfileCommand::Show { name } => commands::show(&store, &name),
            ProfileCommand::Delete { name, yes } => commands::delete(&store, &name, yes),
        },
    }
}
