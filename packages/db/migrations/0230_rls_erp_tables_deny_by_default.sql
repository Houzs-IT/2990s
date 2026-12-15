-- ----------------------------------------------------------------------------
-- 0230 — Row Level Security on the 35 ERP tables that never had it
--        (security audit 2026-12-15, S2990-03, Critical)
--
-- THE HOLE. 35 tables created from 0039 onwards never ran ENABLE ROW LEVEL
-- SECURITY — SO cost and margin, SKU cost and sell prices, purchase invoices,
-- GRNs, DOs, SIs, stock takes, price history. The API reads and writes them
-- with the CALLER's JWT (middleware/auth.ts builds a user-scoped client), so
-- `authenticated` holds table grants, and any staff JWT — including a POS PIN
-- session — could PATCH /rest/v1/mfg_products directly, skipping every API
-- guard. Deactivated staff kept that access too (nothing checked `active`).
--
-- HOW THE APP READS THESE TABLES (checked before writing this):
--   · apps/api: ~all handlers use the user-scoped client → RLS applies, so the
--     policies below must allow what the API legitimately does. Two routes use
--     the service role (product-models.ts, sofa-compartment-photos.ts) and the
--     SO create path inserts one-shot SKUs with it; those bypass RLS.
--   · apps/backend: reads mfg_products directly (mfg-products-queries.ts) as
--     the signed-in user → covered by the read tier.
--   · apps/pos: since the 2026-07-21 cutover it talks to Houzs, not here.
--   · DB triggers that write across these tables (the Houzs sync outbox,
--     0211 rebuild, FIFO) are SECURITY DEFINER or write only same-tier tables.
--
-- THE TIERS. Deny by default; one SELECT/INSERT/UPDATE/DELETE policy per table,
-- for `authenticated` only (anon gets nothing, and loses its table grants).
-- They mirror apps/api/src/lib/staff-gate.ts and the Backend's own role split
-- (apps/backend/src/lib/auth.tsx POS_ONLY_ROLES):
--
--   active   any ACTIVE staff row (inactive staff are out — S2990-09)
--   office   active and a back-office role: sales_director, coordinator,
--            showroom_lead, finance, admin, super_admin (explicit list — an
--            unknown role is refused; the POS selling roles sales,
--            sales_executive, outlet_manager, master_account are never in it)
--   procure  active and coordinator / showroom_lead / finance / admin /
--            super_admin
--
--   table group                         read     write    delete
--   ──────────────────────────────────  ───────  ───────  ───────
--   Sales orders, amendments, revisions active   active   office   (the SO-hatch
--                                                                   roles create
--                                                                   and edit SOs;
--                                                                   stock allocation
--                                                                   rewrites other
--                                                                   SOs' lines as
--                                                                   the caller, so
--                                                                   owner scoping
--                                                                   stays in the
--                                                                   API. Deletes
--                                                                   the API does
--                                                                   for a seller —
--                                                                   create rollback,
--                                                                   line removal —
--                                                                   run on the
--                                                                   service role
--                                                                   after the
--                                                                   route's checks.)
--   (every other group deletes at its write tier)
--   DO / SI / DR / consignment          active   office
--   Catalogue + pricing config          active   office
--   SKU cost history, supplier prices   office   office
--   PO lines, GRN, PI, stock moves docs office   procure
--
-- WHAT THIS DOES NOT DO (documented residuals, see the PR):
--   · Column-level cost hiding. mfg_products.base_price_sen / price1_sen and
--     mfg_sales_order_items.unit_cost_centi stay readable to `active` through
--     PostgREST, because the API reads those rows with select('*') as the user.
--     The API now strips them per role (S2990-05); hiding them in the database
--     needs the cost columns moved to their own table.
--   · Views. Views owned by postgres run as their owner and bypass these
--     policies (e.g. v_*_outstanding). Unchanged here.
--
-- IDEMPOTENT and drift-safe: tables missing in the live DB are skipped with a
-- NOTICE; every pre-existing policy on these tables (including any created
-- out-of-band) is dropped first, because a stray permissive USING (true)
-- policy would silently OR with — and defeat — the tiers below.
-- ----------------------------------------------------------------------------

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ── Role helpers ─────────────────────────────────────────────────────────────
-- SECURITY DEFINER so they can read `staff` regardless of the caller's own
-- grants; STABLE and wrapped as (SELECT fn()) in policies so Postgres evaluates
-- them once per statement, not once per row.

CREATE OR REPLACE FUNCTION public.sec_active_staff_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role::text FROM staff WHERE id = auth.uid() AND active = TRUE;
$$;

CREATE OR REPLACE FUNCTION public.sec_is_active_staff() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.sec_active_staff_role() IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.sec_is_back_office() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  -- An explicit list, so an unknown or future role fails closed.
  SELECT COALESCE(public.sec_active_staff_role()
    IN ('sales_director', 'coordinator', 'showroom_lead', 'finance', 'admin', 'super_admin'), FALSE);
$$;

CREATE OR REPLACE FUNCTION public.sec_is_procurement() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(public.sec_active_staff_role()
    IN ('coordinator', 'showroom_lead', 'finance', 'admin', 'super_admin'), FALSE);
$$;

CREATE OR REPLACE FUNCTION public.sec_is_finance() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(public.sec_active_staff_role() IN ('finance', 'admin', 'super_admin', 'super_admin'), FALSE);
$$;

-- Policies run with the caller's privileges, so `authenticated` must be able to
-- EXECUTE them. They only ever answer about the caller themself. anon: never.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sec_active_staff_role()', 'sec_is_active_staff()', 'sec_is_back_office()',
                           'sec_is_procurement()', 'sec_is_finance()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;

-- ── Policies ────────────────────────────────────────────────────────────────
DO $$
DECLARE
  r      record;
  p      record;
  rd     text;
  wr     text;
  dl     text;
  tier   jsonb := jsonb_build_object(
           'active',  '(SELECT public.sec_is_active_staff())',
           'office',  '(SELECT public.sec_is_back_office())',
           'procure', '(SELECT public.sec_is_procurement())');
BEGIN
  FOR r IN SELECT * FROM (VALUES
      -- Sales orders and their change records
      ('mfg_sales_orders',           'active', 'active', 'office'),
      ('mfg_sales_order_items',      'active', 'active', 'office'),
      ('so_amendments',              'active', 'active', 'office'),
      ('so_amendment_lines',         'active', 'active', 'office'),
      ('so_revisions',               'active', 'active', 'office'),
      -- Downstream sales documents
      ('delivery_orders',            'active', 'office', 'office'),
      ('delivery_order_items',       'active', 'office', 'office'),
      ('sales_invoices',             'active', 'office', 'office'),
      ('sales_invoice_items',        'active', 'office', 'office'),
      ('delivery_returns',           'active', 'office', 'office'),
      ('delivery_return_items',      'active', 'office', 'office'),
      ('consignment_orders',         'active', 'office', 'office'),
      ('consignment_order_items',    'active', 'office', 'office'),
      ('consignment_notes',          'active', 'office', 'office'),
      ('consignment_note_items',     'active', 'office', 'office'),
      -- Catalogue and pricing configuration
      ('mfg_products',               'active', 'office', 'office'),
      ('product_models',             'active', 'office', 'office'),
      ('product_dept_configs',       'active', 'office', 'office'),
      ('fabrics',                    'active', 'office', 'office'),
      ('fabric_trackings',           'active', 'office', 'office'),
      ('maintenance_config_history', 'active', 'office', 'office'),
      ('sofa_combo_pricing',         'active', 'office', 'office'),
      ('sofa_quick_picks',           'active', 'office', 'office'),
      -- Cost-bearing catalogue side tables
      ('master_price_history',       'office', 'office', 'office'),
      ('supplier_material_bindings', 'office', 'office', 'office'),
      -- Procurement and stock documents
      ('purchase_order_items',       'office', 'procure', 'procure'),
      ('po_revisions',               'office', 'procure', 'procure'),
      ('grns',                       'office', 'procure', 'procure'),
      ('grn_items',                  'office', 'procure', 'procure'),
      ('purchase_invoices',          'office', 'procure', 'procure'),
      ('purchase_invoice_items',     'office', 'procure', 'procure'),
      ('stock_transfers',            'office', 'procure', 'procure'),
      ('stock_transfer_lines',       'office', 'procure', 'procure'),
      ('stock_takes',                'office', 'procure', 'procure'),
      ('stock_take_lines',           'office', 'procure', 'procure')
    ) AS v(tbl, rd_tier, wr_tier, del_tier)
  LOOP
    IF to_regclass(format('public.%I', r.tbl)) IS NULL THEN
      RAISE NOTICE '0230: table public.% does not exist here — skipped', r.tbl;
      CONTINUE;
    END IF;

    rd := tier ->> r.rd_tier;
    wr := tier ->> r.wr_tier;
    dl := tier ->> r.del_tier;

    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = r.tbl LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, r.tbl);
    END LOOP;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', r.tbl);

    EXECUTE format('CREATE POLICY sec_select ON public.%I FOR SELECT TO authenticated USING (%s)', r.tbl, rd);
    EXECUTE format('CREATE POLICY sec_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)', r.tbl, wr);
    EXECUTE format('CREATE POLICY sec_update ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', r.tbl, wr, wr);
    EXECUTE format('CREATE POLICY sec_delete ON public.%I FOR DELETE TO authenticated USING (%s)', r.tbl, dl);
  END LOOP;
END $$;

COMMIT;
