use std::path::PathBuf;

use clap::{Args, Parser, Subcommand};

#[derive(Debug, Parser)]
#[command(name = "proai", version, about = "A profile-based prompt-ai CLI")]
pub struct Cli {
    /// Override the config directory (default: ~/.config/proai on Unix)
    #[arg(long, global = true, env = "PROAI_CONFIG_DIR", value_name = "DIR")]
    pub config_dir: Option<PathBuf>,

    #[command(subcommand)]
    pub command: Command,
}

#[derive(Debug, Subcommand)]
pub enum Command {
    /// Manage profiles
    #[command(subcommand)]
    Profile(ProfileCommand),
}

#[derive(Debug, Subcommand)]
pub enum ProfileCommand {
    /// Create a profile (prompts for any value not given as a flag)
    Create(CreateArgs),
    /// List all profiles
    List,
    /// Show a profile (API key is masked)
    Show {
        /// Profile name
        name: String,
    },
    /// Delete a profile
    Delete {
        /// Profile name
        name: String,
        /// Skip the confirmation prompt
        #[arg(short, long)]
        yes: bool,
    },
}

#[derive(Debug, Args)]
pub struct CreateArgs {
    /// Profile name
    #[arg(long)]
    pub name: Option<String>,

    /// API key (prefer the prompt or the env var: flags end up in shell history)
    #[arg(long, env = "PROAI_API_KEY", hide_env_values = true)]
    pub api_key: Option<String>,

    /// Text to prepend to requests
    #[arg(long)]
    pub system_prompt: Option<String>,

    /// Overwrite the profile if it already exists
    #[arg(long)]
    pub force: bool,
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::CommandFactory;

    #[test]
    fn cli_definition_is_valid() {
        Cli::command().debug_assert();
    }
}
