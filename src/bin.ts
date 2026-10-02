#!/usr/bin/env node
import { run } from './cli.js';

// `prollm ... | head` closes the pipe early; that is not an error.
process.stdout.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EPIPE') process.exit(0);
  throw err;
});

run(process.argv.slice(2)).catch((err: Error) => {
  // Ctrl+C during an interactive question
  if (err?.name === 'ExitPromptError') process.exit(130);
  process.stderr.write(`prollm: ${err?.message ?? err}\n`);
  process.exit(1);
});
