//! Ctrl+C: ends the program, except while a chat is answering. Then the first one only stops the answer.

use std::sync::Once;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

static ANSWERING: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);

pub fn install() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let _ = ctrlc::set_handler(|| {
            if ANSWERING.load(SeqCst) && !STOP.swap(true, SeqCst) {
                return;
            }
            // Questions and the spinner may have changed the cursor.
            eprint!("\x1b[?25h");
            std::process::exit(130);
        });
    });
}

/// While this exists, Ctrl+C stops the answer instead of the program.
pub struct Answering(());

impl Answering {
    pub fn start() -> Self {
        install();
        STOP.store(false, SeqCst);
        ANSWERING.store(true, SeqCst);
        Self(())
    }
}

impl Drop for Answering {
    fn drop(&mut self) {
        ANSWERING.store(false, SeqCst);
        STOP.store(false, SeqCst);
    }
}

/// True once Ctrl+C was pressed during an answer.
pub fn stopped() -> bool {
    STOP.load(SeqCst)
}
