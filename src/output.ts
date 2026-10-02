const FENCED = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/i;

/**
 * If the whole response is a JSON object or array (optionally inside a single
 * code fence), returns it pretty-printed; otherwise returns the text unchanged.
 */
export function formatResponse(text: string): { text: string; isJson: boolean } {
  const trimmed = text.trim();
  const candidate = (FENCED.exec(trimmed)?.[1] ?? trimmed).trim();
  if (/^[[{]/.test(candidate)) {
    try {
      return { text: JSON.stringify(JSON.parse(candidate), null, 2), isJson: true };
    } catch {
      // not JSON after all
    }
  }
  return { text: trimmed, isJson: false };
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

export function useColor(stream: { isTTY?: boolean }): boolean {
  return Boolean(stream.isTTY) && !process.env.NO_COLOR;
}
