// A press that the Houzs ERP refused because it is under maintenance. Its own
// file: apiClient.ts tells it, houzs-closed.ts reads it, and they need each other.

let refused = false;
let askNow: () => void = () => {};

/** The cart saves itself; nobody pressed anything. */
const SAVED_BY_ITSELF = /\/pos-cart$/;

export const pressRefused = (): boolean => refused;
export const forgetRefusal = (): void => { refused = false; };
export const onRefusal = (ask: () => void): (() => void) => {
  askNow = ask;
  return () => { askNow = () => {}; };
};

/** Looks at an answer of the ERP, without using it up. */
export async function noteRefusal(res: Response, url: string, method: string): Promise<void> {
  if (res.status !== 503) return;
  const body = (await res.clone().json().catch(() => null)) as { code?: unknown } | null;
  if (body?.code !== 'SYSTEM_UPGRADE') return;
  if (!/^(GET|HEAD)$/i.test(method) && !SAVED_BY_ITSELF.test(url)) refused = true;
  askNow();
}
