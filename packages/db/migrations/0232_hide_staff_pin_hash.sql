-- ----------------------------------------------------------------------------
-- 0232 — staff.pin_hash is never readable by a client
--        (security audit 2026-12-15, S2990-06, High)
--
-- THE HOLE. 0002's staff_select_authenticated lets any active staff SELECT
-- every staff row, with no column restriction, and pin_hash is a column on
-- staff. A salesperson could GET /rest/v1/staff?select=pin_hash and crack the
-- bcrypt hashes offline (cost 10 over a 10^6 keyspace: hours), then sign in as
-- any PIN user — an outlet_manager with view-all included.
--
-- THE FIX. Postgres cannot revoke one column out of a table-level grant, so the
-- table-level SELECT is revoked from anon and authenticated and re-granted
-- column by column, every column EXCEPT pin_hash. The list is read from the
-- catalog at apply time, so it matches the live table whatever columns it has.
--
-- WHO STILL READS pin_hash. Only the API's service-role client
-- (routes/pos.ts pin-login / verify-pin, routes/admin.ts PIN reset), which is
-- unaffected. RLS helpers (is_staff, sec_*) are SECURITY DEFINER and read staff
-- as the owner. Checked before writing this: no user-scoped client in apps/api
-- or apps/backend selects `*` or pin_hash from staff — every select names its
-- columns. A select('*') on staff by a signed-in user would now fail with
-- "permission denied", so keep naming columns.
--
-- ⚠️ FOLLOW-UP FOR FUTURE MIGRATIONS. A column added to staff later is NOT
-- readable by `authenticated` until it is granted explicitly:
--     GRANT SELECT (new_col) ON public.staff TO authenticated;
--
-- Idempotent.
-- ----------------------------------------------------------------------------

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
DECLARE cols text;
BEGIN
  SELECT string_agg(format('%I', column_name), ', ' ORDER BY ordinal_position)
    INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'staff' AND column_name <> 'pin_hash';

  EXECUTE 'REVOKE SELECT ON TABLE public.staff FROM anon, authenticated';
  -- A column-level grant left over from a previous run would survive the
  -- table-level revoke; take pin_hash away explicitly as well.
  EXECUTE 'REVOKE SELECT (pin_hash) ON TABLE public.staff FROM anon, authenticated';
  EXECUTE format('GRANT SELECT (%s) ON TABLE public.staff TO authenticated', cols);
END $$;

COMMIT;
