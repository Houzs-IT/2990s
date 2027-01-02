// The one way to make a Supabase client here: every read through it is whole or an error (complete-reads.ts).
// reads-past-1000.test.ts fails when a file takes createClient from the library itself.
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { completeReads } from '@2990s/shared/complete-reads';

export const createClient = ((url: string, key: string, options?: Parameters<typeof createSupabaseClient>[2]) =>
  createSupabaseClient(url, key, {
    ...options,
    global: { ...options?.global, fetch: completeReads(options?.global?.fetch ?? ((input, init) => fetch(input, init))) },
  })) as typeof createSupabaseClient;
