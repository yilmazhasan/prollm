import { stripControls } from './output.js';

/** Yields the `data` of each server-sent event; `onData` is called for every chunk received. */
export async function* sseData(body: ReadableStream<Uint8Array>, onData: () => void = () => {}): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    onData();
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) {
      if (line.startsWith('data:')) yield line.slice(5).trim();
    }
  }
  buffer += decoder.decode();
  if (buffer.startsWith('data:')) yield buffer.slice(5).trim();
}

// An escape sequence (or a \r\n) at the end of a chunk that the next chunk may complete.
const UNFINISHED =
  // eslint-disable-next-line no-control-regex
  /(?:\x1b(?:\[[0-?]*[ -/]*|\][^\x07\x1b]*\x1b?|[PX^_][^\x1b]*\x1b?)?|\x9b[0-?]*[ -/]*|\r)$/;

/** Text that may still turn out to be JSON, bare or in a code fence. */
function maybeJson(text: string): boolean {
  const start = text.trimStart();
  return /^[[{]/.test(start) || /^```(?:json)?\s*(?:\n|$)/i.test(start) || '```json'.startsWith(start.toLowerCase());
}

export interface PrinterOptions {
  /** Remove escape sequences, for terminals. */
  clean: boolean;
  /** Hold back an answer that looks like JSON, so it can be formatted when complete. */
  holdJson: boolean;
}

/** Prints an answer piece by piece. */
export class StreamPrinter {
  private pending = '';
  /** True once anything has been written; until then the caller can still print the answer itself. */
  started = false;

  constructor(
    private readonly write: (text: string) => void,
    private readonly options: PrinterOptions,
  ) {}

  push(text: string): void {
    this.pending += text;
    if (!this.started) {
      this.pending = this.pending.trimStart();
      if (!this.pending || (this.options.holdJson && maybeJson(this.pending))) return;
    }
    // Trailing whitespace waits too, so the answer ends in exactly one newline.
    const tail = this.options.clean ? (UNFINISHED.exec(this.pending)?.index ?? this.pending.length) : this.pending.length;
    const ready = this.pending.slice(0, tail).trimEnd();
    this.pending = this.pending.slice(ready.length);
    this.emit(ready);
  }

  /** Writes what is left and ends the line; does nothing if nothing was printed yet. */
  end(): void {
    if (!this.started) return;
    this.emit(this.pending.trimEnd());
    this.pending = '';
    this.write('\n');
  }

  private emit(text: string): void {
    const out = this.options.clean ? stripControls(text) : text;
    if (!out) return;
    this.started = true;
    this.write(out);
  }
}
