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
--   table                               read     write    delete
--   ──────────────────────────────────  ───────  ───────  ───────
--   accounts                            office   finance  finance  (finance, admin,
--   journal_entries(+_lines)            office   finance  finance   super_admin)
--   payment_vouchers(+_lines)           office   finance  finance
--   pv_allocations                      office   finance  finance
--   customer_credits                    active   finance  finance  (*)
--   inventory_movements                 active   office   office
--   inventory_lots                      active   office   office   (stock-on-hand
--                                                                    reads for the
--                                                                    SO hatch go
--                                                                    through
--                                                                    v_inventory_lots_open;
--                                                                    the FIFO trigger
--                                                                    writes lots as
--                                                                    the invoker,
--                                                                    and movements
--                                                                    are office-only)
--   inventory_lot_consumptions          office   office   office   (COGS)
--   mfg_sales_order_payments            active   active   office   (deposits are
--                                                                    taken at SO
--                                                                    create)
--   delivery_order_payments,            active   office   office
--     sales_invoice_payments,
--     consignment_*_payments
--   consignment_sales_orders(+_items),  active   office   office
--     consignment_delivery_orders(+_items),
--     consignment_delivery_returns(+_items)
--   mfg_so_price_overrides              active   office   office   (API: admin only)
--   purchase_returns(+_items),          office   procure  procure
--     purchase_consignment_* (6 tables)
--
--   (*) Customer credit is money owed to a customer. The API books it on the
--       service-role ledger client after the route's own gate (SO cancel, SI
--       credit apply / cancel / overpay), so no signed-in user can INSERT a
--       credit directly any more.
--
-- Review of #890 (M2) added every table from pv_allocations down: they still
-- carried FOR ALL … USING (true) after the first draft of this migration.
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
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
DECLARE
  r    record;
  p    record;
  tier jsonb := jsonb_build_object(
          'active',  '(SELECT public.sec_is_active_staff())',
          'office',  '(SELECT public.sec_is_back_office())',
          'procure', '(SELECT public.sec_is_procurement())',
          'finance', '(SELECT public.sec_is_finance())');
  rd   text;
  wr   text;
  dl   text;
BEGIN
  IF to_regprocedure('public.sec_is_finance()') IS NULL THEN
    RAISE EXCEPTION '0231 needs the role helpers from 0230 — apply 0230 first';
  END IF;

  FOR r IN SELECT * FROM (VALUES
      ('accounts',                            'office', 'finance', 'finance'),
      ('journal_entries',                     'office', 'finance', 'finance'),
      ('journal_entry_lines',                 'office', 'finance', 'finance'),
      ('payment_vouchers',                    'office', 'finance', 'finance'),
      ('payment_voucher_lines',               'office', 'finance', 'finance'),
      ('pv_allocations',                      'office', 'finance', 'finance'),
      ('customer_credits',                    'active', 'finance', 'finance'),
      ('inventory_movements',                 'active', 'office',  'office'),
      ('inventory_lots',                      'active', 'office',  'office'),
      ('inventory_lot_consumptions',          'office', 'office',  'office'),
      ('mfg_sales_order_payments',            'active', 'active',  'office'),
      ('delivery_order_payments',             'active', 'office',  'office'),
      ('sales_invoice_payments',              'active', 'office',  'office'),
      ('consignment_sales_order_payments',    'active', 'office',  'office'),
      ('consignment_delivery_order_payments', 'active', 'office',  'office'),
      ('consignment_sales_orders',            'active', 'office',  'office'),
      ('consignment_sales_order_items',       'active', 'office',  'office'),
      ('consignment_delivery_orders',         'active', 'office',  'office'),
      ('consignment_delivery_order_items',    'active', 'office',  'office'),
      ('consignment_delivery_returns',        'active', 'office',  'office'),
      ('consignment_delivery_return_items',   'active', 'office',  'office'),
      ('mfg_so_price_overrides',              'active', 'office',  'office'),
      ('purchase_returns',                    'office', 'procure', 'procure'),
      ('purchase_return_items',               'office', 'procure', 'procure'),
      ('purchase_consignment_orders',         'office', 'procure', 'procure'),
      ('purchase_consignment_order_items',    'office', 'procure', 'procure'),
      ('purchase_consignment_receives',       'office', 'procure', 'procure'),
      ('purchase_consignment_receive_items',  'office', 'procure', 'procure'),
      ('purchase_consignment_returns',        'office', 'procure', 'procure'),
      ('purchase_consignment_return_items',   'office', 'procure', 'procure')
    ) AS v(tbl, rd_tier, wr_tier, del_tier)
  LOOP
    IF to_regclass(format('public.%I', r.tbl)) IS NULL THEN
      RAISE NOTICE '0231: table public.% does not exist here — skipped', r.tbl;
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
