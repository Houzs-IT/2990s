-- ----------------------------------------------------------------------------
-- 0231 — The GL, payment vouchers and the stock ledger are no longer writable
--        by every signed-in user (security audit 2026-12-15, S2990-04, Critical)
--
-- THE HOLE. 0052 (accounts, journal_entries, journal_entry_lines), 0189
-- (payment_vouchers, payment_voucher_lines) and 0050 (inventory_movements)
-- gave `authenticated` FOR ALL … USING (true) WITH CHECK (true). Any staff JWT —
-- a salesperson's PIN session included — could insert and post journal
-- entries, create payment vouchers, or write stock movements straight through
-- PostgREST.
--
-- THE TIERS (helpers from 0230; mirror apps/api/src/lib/staff-gate.ts):
--
--   table                          read     write
--   ─────────────────────────────  ───────  ────────
--   accounts                       office   finance   (finance, admin, super_admin)
--   journal_entries(+_lines)       office   finance
--   payment_vouchers(+_lines)      office   finance
--   inventory_movements            active   office
--
-- WHY THE STOCK LEDGER IS "office", NOT "finance". Movements are written as a
-- side effect of ordinary back-office documents — a GRN (coordinator), a DO or
-- DR (sales_director / coordinator), a stock transfer or take. Finance-only
-- would break those flows. What IS finance/warehouse-only is the MANUAL
-- adjustment, and that is gated in the API (POST /inventory/adjustments →
-- STOCK_ADJUST_ROLES). The POS selling roles lose all write access.
--
-- WHY SI/PI CONFIRMATION STILL POSTS TO THE GL. Confirming, editing or
-- cancelling an SI/PI auto-posts (or reverses) its journal entry. Those
-- postings now run on the service-role "ledger" client in the API
-- (staff-gate.ts ledgerClient), after the route's own role gate — so a
-- coordinator or sales_director can still confirm an SI, but can no longer
-- write an arbitrary journal entry.
--
-- ROLLOUT ORDER: deploy the API change first (it moves the auto-postings to the
-- ledger client), THEN apply this. Applied before the API, a coordinator
-- confirming an SI would be refused at the journal_entries insert.
--
-- Idempotent: every existing policy on these tables is dropped and recreated.
-- ----------------------------------------------------------------------------

BEGIN;

DO $$
DECLARE
  r    record;
  p    record;
  tier jsonb := jsonb_build_object(
          'active',  '(SELECT public.sec_is_active_staff())',
          'office',  '(SELECT public.sec_is_back_office())',
          'finance', '(SELECT public.sec_is_finance())');
  rd   text;
  wr   text;
BEGIN
  IF to_regprocedure('public.sec_is_finance()') IS NULL THEN
    RAISE EXCEPTION '0231 needs the role helpers from 0230 — apply 0230 first';
  END IF;

  FOR r IN SELECT * FROM (VALUES
      ('accounts',              'office', 'finance'),
      ('journal_entries',       'office', 'finance'),
      ('journal_entry_lines',   'office', 'finance'),
      ('payment_vouchers',      'office', 'finance'),
      ('payment_voucher_lines', 'office', 'finance'),
      ('inventory_movements',   'active', 'office')
    ) AS v(tbl, rd_tier, wr_tier)
  LOOP
    IF to_regclass(format('public.%I', r.tbl)) IS NULL THEN
      RAISE NOTICE '0231: table public.% does not exist here — skipped', r.tbl;
      CONTINUE;
    END IF;

    rd := tier ->> r.rd_tier;
    wr := tier ->> r.wr_tier;

    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = r.tbl LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, r.tbl);
    END LOOP;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', r.tbl);

    EXECUTE format('CREATE POLICY sec_select ON public.%I FOR SELECT TO authenticated USING (%s)', r.tbl, rd);
    EXECUTE format('CREATE POLICY sec_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)', r.tbl, wr);
    EXECUTE format('CREATE POLICY sec_update ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', r.tbl, wr, wr);
    EXECUTE format('CREATE POLICY sec_delete ON public.%I FOR DELETE TO authenticated USING (%s)', r.tbl, wr);
  END LOOP;
END $$;

COMMIT;
