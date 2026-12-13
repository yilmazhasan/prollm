#!/usr/bin/env node
import { run } from './cli.js';
import { forStream } from './output.js';

// `prollm ... | head` closes the pipe early; that is not an error.
process.stdout.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EPIPE') process.exit(0);
  throw err;
});

run(process.argv.slice(2)).catch((err: Error) => {
  // Ctrl+C during an interactive question
  if (err?.name === 'ExitPromptError') process.exit(130);
  // Error messages can quote the server's response, so they are cleaned like model output.
  process.stderr.write(forStream(`prollm: ${err?.message ?? err}\n`, process.stderr));
  process.exit(1);
});
