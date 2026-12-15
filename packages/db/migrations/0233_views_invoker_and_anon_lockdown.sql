-- ----------------------------------------------------------------------------
-- 0233 — Views obey RLS; `anon` can call nothing and read no view; the last
--        USING (true) policies need an ACTIVE staff row
--        (independent review of #890: M1, S4, S5)
--
-- M1 — VIEWS BYPASSED EVERY POLICY. All public views are owned by postgres and
-- were created without security_invoker, so a query through a view ran with
-- the OWNER's rights and ignored RLS on the tables underneath. 0193 also
-- granted them to anon. With the public anon key, or as deactivated staff,
-- anyone could read mfg_sales_orders_with_payment_totals (customer names,
-- phones, cost, margin), v_gl_entries, v_account_balances, AP/AR aging,
-- v_inventory_value and v_cogs_entries. (The comment in 0076 that says the
-- views "inherit RLS" is wrong for Postgres < 15 semantics and for any view
-- without security_invoker.)
--   Fix: every view in `public` gets security_invoker = true (Postgres 15+),
--   so it is evaluated with the CALLER's rights and the 0230/0231 tiers apply
--   through it; and anon loses every privilege on it. A seller reading a view
--   over office-only tables now sees no rows from those tables — the same
--   answer as asking the tables directly.
--
-- S5 — ANON COULD CALL SECURITY DEFINER FUNCTIONS. Postgres grants EXECUTE on
-- every new function to PUBLIC, and Supabase's default privileges also grant it
-- to anon directly, so revoking from one is not enough. With the public anon
-- key anyone could call upsert_customer_by_name_phone, set_customer_demographics,
-- rename_sofa_compartment, next_po_number and more.
--   Fix: for every function in `public` (not owned by an extension), EXECUTE is
--   revoked from PUBLIC and anon, and re-granted to authenticated and
--   service_role exactly where they could call it before. Nothing in this repo
--   calls an RPC as anon: the pre-auth routes (pin-login, campaign promos) use
--   the service role. Default privileges are changed too, so a function a later
--   migration creates is not anon-callable by accident.
--
-- S4 — campaign_promos / campaign_promo_redemptions had SELECT USING (true) for
-- every signed-in user (0212), exposing customer names and phones. The only
-- reader is the API's service-role client (routes/campaign-promos.ts), so the
-- client policies are dropped: deny by default.
--
-- REMAINING USING (true). Every other public policy whose predicate is the
-- literal `true` (config and logistics tables: trips, warehouses, so_settings,
-- my_localities, …) is narrowed to "the caller has an ACTIVE staff row", so a
-- deactivated account stops working everywhere. The write tiers of these
-- tables are not otherwise changed here (see the PR's residual-risk notes).
--
-- ORDER: after 0230 (needs sec_is_active_staff) and after the API in this PR is
-- deployed. Idempotent.
-- ----------------------------------------------------------------------------

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
BEGIN
  IF to_regprocedure('public.sec_is_active_staff()') IS NULL THEN
    RAISE EXCEPTION '0233 needs the role helpers from 0230 — apply 0230 first';
  END IF;
END $$;

-- ── M1: views run as the caller, and never for anon ─────────────────────────
DO $$
DECLARE v record;
BEGIN
  FOR v IN
    SELECT c.relname
      FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', v.relname);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', v.relname);
  END LOOP;

  -- Materialized views cannot be security_invoker; none exist today, but if
  -- one appears it must not be readable by anon either.
  FOR v IN SELECT c.relname FROM pg_class c
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'm' LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', v.relname);
  END LOOP;
END $$;

-- ── S5: no function in public is callable by anon ────────────────────────────
DO $$
DECLARE
  f        record;
  had_auth boolean;
  had_svc  boolean;
BEGIN
  FOR f IN
    SELECT p.oid, p.oid::regprocedure AS sig
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.prokind IN ('f', 'p')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    had_auth := has_function_privilege('authenticated', f.oid, 'EXECUTE');
    had_svc  := has_function_privilege('service_role',  f.oid, 'EXECUTE');
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.sig);
    IF had_auth THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig); END IF;
    IF had_svc  THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',  f.sig); END IF;
  END LOOP;
END $$;

-- Functions created later by the migration role: drop Supabase's schema-level
-- default grant to anon. (Postgres's own global default — EXECUTE to PUBLIC —
-- cannot be removed per schema, and removing it globally would also strip it
-- from extension functions installed later. So every new SECURITY DEFINER
-- function must still say `REVOKE ALL ON FUNCTION … FROM PUBLIC, anon`;
-- packages/db/scripts/migration-security.test.mjs fails CI if one does not.)
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon;
-- Same for tables and sequences created later (re-review of #890): a new
-- table no longer starts out granted to anon. Existing grants are untouched;
-- every table still needs RLS (enforced by migration-security.test.mjs).
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES    FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;

-- The 2-argument release_campaign_promo (0212) releases APPLIED redemptions
-- too. The API calls the 3-argument form since this PR; the old one is
-- dropped here, not in 0229, because 0229 lands before the new API does.
DROP FUNCTION IF EXISTS public.release_campaign_promo(uuid, text);

-- ── S4: campaign promos are service-role only ────────────────────────────────
DROP POLICY IF EXISTS cp_select_staff  ON public.campaign_promos;
DROP POLICY IF EXISTS cpr_select_staff ON public.campaign_promo_redemptions;
REVOKE ALL ON TABLE public.campaign_promos, public.campaign_promo_redemptions FROM anon, authenticated;

-- ── Remaining USING (true) → active staff ────────────────────────────────────
DO $$
DECLARE
  p   record;
  act constant text := '(SELECT public.sec_is_active_staff())';
BEGIN
  FOR p IN
    SELECT tablename, policyname, cmd, qual, with_check
      FROM pg_policies
     WHERE schemaname = 'public'
       AND (qual = 'true' OR with_check = 'true')
  LOOP
    IF p.cmd = 'INSERT' THEN
      EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (%s)', p.policyname, p.tablename, act);
    ELSIF p.cmd = 'SELECT' OR p.cmd = 'DELETE' THEN
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)', p.policyname, p.tablename, act);
    ELSE
      -- UPDATE / ALL: narrow whichever side was `true`, keep the other.
      IF p.qual = 'true' THEN
        EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)', p.policyname, p.tablename, act);
      END IF;
      IF p.with_check = 'true' THEN
        EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (%s)', p.policyname, p.tablename, act);
      END IF;
    END IF;
  END LOOP;
END $$;

COMMIT;
