const FENCED = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/i;

/**
 * Finds JSON in a response: the whole text, or the inside of a single code
 * fence. Without `anyValue` only objects and arrays count, so plain answers
 * like `42` or `"Paris"` stay text.
 */
export function extractJson(text: string, anyValue = false): { value: unknown } | undefined {
  const trimmed = text.trim();
  const candidate = (FENCED.exec(trimmed)?.[1] ?? trimmed).trim();
  if (!anyValue && !/^[[{]/.test(candidate)) return undefined;
  try {
    return { value: JSON.parse(candidate) };
  } catch {
    return undefined;
  }
}

/**
 * If the whole response is a JSON object or array (optionally inside a single
 * code fence), returns it pretty-printed; otherwise returns the text unchanged.
 */
export function formatResponse(text: string): { text: string; isJson: boolean } {
  const found = extractJson(text);
  if (found) return { text: JSON.stringify(found.value, null, 2), isJson: true };
  return { text: text.trim(), isJson: false };
}

const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/** Adds ANSI colors to pretty-printed JSON. */
export function colorizeJson(json: string): string {
  return json.replace(TOKEN, (match, str: string | undefined, colon: string | undefined) => {
    if (str && colon) return `\x1b[36m${str}\x1b[0m${colon}`;
    if (str) return `\x1b[32m${str}\x1b[0m`;
    if (/^[tfn]/.test(match)) return `\x1b[35m${match}\x1b[0m`;
    return `\x1b[33m${match}\x1b[0m`;
  });
}

// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[PX^_][^\x1b]*(?:\x1b\\)?|.?)|\x9b[0-?]*[ -/]*[@-~]/g;
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/**
 * Removes escape sequences and control characters (keeping newlines and tabs).
 * Model output and server errors are untrusted: printed raw to a terminal they
 * could rewrite the screen, change the title or set the clipboard (OSC 52).
 */
export function stripControls(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(ESCAPES, '').replace(CONTROLS, '');
}

/** What to write to `stream`: cleaned when it is a terminal, untouched when piped. */
export function forStream(text: string, stream: { isTTY?: boolean }): string {
  return stream.isTTY ? stripControls(text) : text;
}

export function useColor(stream: { isTTY?: boolean }): boolean {
  return Boolean(stream.isTTY) && !process.env.NO_COLOR;
}
