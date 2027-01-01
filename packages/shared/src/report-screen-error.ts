// Tells the API that a screen failed (POST /client-errors). Sends the address without its
// query, the error's type and the entry file's name as the version: never its message.
// A few per page load at most, and it never throws.

const MAX_PER_LOAD = 5;

interface Page {
  location: { pathname: string };
  document: { querySelector(selector: string): { getAttribute(name: string): string | null } | null };
  addEventListener(type: string, listener: (event: any) => void): void;
}

export function screenErrorReporter(app: 'pos' | 'office', apiUrl: string | undefined, page: Page) {
  const sent = new Set<string>();

  const report = (error: unknown): void => {
    try {
      if (!apiUrl) return;
      const name = error instanceof Error ? error.name : 'Error';
      // A request cut off because the person moved on is not a fault.
      if (name === 'AbortError') return;
      const path = page.location.pathname;
      const key = `${path} ${name}`;
      if (sent.size >= MAX_PER_LOAD || sent.has(key)) return;
      sent.add(key);
      const entry = page.document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute('src');
      void fetch(`${apiUrl}/client-errors`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ app, path, name, version: entry?.split('/').pop() ?? '' }),
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // Reporting an error must never make another one.
    }
  };

  /** Errors no screen caught. A script from another site gives no error object and is left out. */
  const watch = (): void => {
    page.addEventListener('error', (e: { error?: unknown }) => {
      if (e.error) report(e.error);
    });
    page.addEventListener('unhandledrejection', (e: { reason?: unknown }) => report(e.reason));
  };

  return { report, watch };
}
