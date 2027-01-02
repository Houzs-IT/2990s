import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { completeReads } from '@2990s/shared/complete-reads';

/* On the Houzs target nothing here asks Supabase: every caller looks at the target first. That
   build leaves the library out, which was a seventh of what the POS loads to start (2026-12-27). */
const ON_HOUZS = import.meta.env.VITE_BACKEND_TARGET === 'houzs';

function connect(): SupabaseClient {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (!url || !publishableKey) {
    throw new Error(
      'VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY must be set in monorepo root .env.',
    );
  }
  // Same singleton pattern as Backend. PIN-layer for shared-device staff
  // switching lands in Phase 2 — for MVP, email+password sign-in only.
  return createClient(url, publishableKey, {
    // Every read is whole or an error, never the first 1,000 rows.
    global: { fetch: completeReads((input, init) => fetch(input, init)) },
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'sb-pos-auth-token',
    },
  });
}

export const supabase = ON_HOUZS ? (null as unknown as SupabaseClient) : connect();
