-- 0228 — commission v5 (owner 2026-12-09): a group target per showroom, a
-- per-person "counts toward group sales" switch, and what each locked period
-- recorded per order, so a later change is paid in the next open period.
--
--   hr_salesperson_profiles.counts_toward_group
--              true = the person's sales count toward their showroom's group
--              total (every row before this migration).
--
--   hr_showroom_targets
--              a showroom's own group target. A showroom with no row is judged
--              on hr_commission_config.showroom_kpi_threshold_centi, which is
--              how every showroom was judged before this migration.
--
--   hr_payout_periods.orders_json
--              jsonb array of {docNo, staffId, goodsCenti, excludedCenti,
--              kpiUnits}: what each order put into the payout when the period
--              was locked. '[]' on every row before this migration.
--
-- Additive with defaults: the API deployed before this one selects explicit
-- columns and never sees these, so applying this first changes nothing live.
-- It MUST be applied before the API that selects them is deployed.
--
-- Reverse:
--   ALTER TABLE public.hr_payout_periods DROP CONSTRAINT IF EXISTS hr_payout_periods_orders_array_chk;
--   ALTER TABLE public.hr_payout_periods DROP COLUMN IF EXISTS orders_json;
--   DROP TABLE IF EXISTS public.hr_showroom_targets;
--   ALTER TABLE public.hr_salesperson_profiles DROP COLUMN IF EXISTS counts_toward_group;

ALTER TABLE public.hr_salesperson_profiles
  ADD COLUMN IF NOT EXISTS counts_toward_group boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.hr_showroom_targets (
  -- The same id hr_salesperson_profiles.showroom_id holds (text since 0216).
  showroom_id      text PRIMARY KEY,
  showroom_name    text NOT NULL DEFAULT '',
  threshold_centi  bigint NOT NULL CHECK (threshold_centi >= 0),
  updated_by_name  text NOT NULL DEFAULT '',
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- Reached only through apps/api/src/routes/commission.ts on the service-role
-- client, like hr_payout_periods: RLS on, admin-only for any other door.
ALTER TABLE public.hr_showroom_targets ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  CREATE POLICY hr_showroom_targets_admin_all ON public.hr_showroom_targets
    FOR ALL TO authenticated
    USING (current_staff_role() IN ('admin', 'super_admin'))
    WITH CHECK (current_staff_role() IN ('admin', 'super_admin'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE public.hr_payout_periods
  ADD COLUMN IF NOT EXISTS orders_json jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$ BEGIN
  ALTER TABLE public.hr_payout_periods
    ADD CONSTRAINT hr_payout_periods_orders_array_chk
    CHECK (jsonb_typeof(orders_json) = 'array');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMENT ON COLUMN public.hr_salesperson_profiles.counts_toward_group IS
  'True = this person''s sales count toward their showroom''s group total. (0228, 2026-12-09)';
COMMENT ON TABLE public.hr_showroom_targets IS
  'A showroom''s own group sales target; no row = the scheme target in hr_commission_config. (0228, 2026-12-09)';
COMMENT ON COLUMN public.hr_payout_periods.orders_json IS
  'What each order put into the payout when the period was locked: [{docNo, staffId, goodsCenti, excludedCenti, kpiUnits}]. A later change is paid in the next open period. (0228, 2026-12-09)';
