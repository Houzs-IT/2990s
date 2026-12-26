const words = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * What a refused request says, for a person to read. `authedFetch` throws
 * `409 Conflict: {"error":"duplicate","message":"There is one already."}`: the server's
 * sentence is in `message` or `reason`, and `error` is only a code.
 */
export function serverWords(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const from = text.indexOf('{');
  if (from < 0) return text;
  try {
    const body = JSON.parse(text.slice(from)) as { message?: unknown; reason?: unknown; error?: unknown };
    return words(body.message) || words(body.reason) || words(body.error).replaceAll('_', ' ') || text;
  } catch {
    return text;
  }
}
