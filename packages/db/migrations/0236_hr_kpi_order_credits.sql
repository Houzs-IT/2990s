-- 0236 — an item KPI credited to one named order that its rule's start date
-- leaves out (owner 2026-12-25: 2990-SO-2608-046 only, every other order keeps
-- the rule as it is).
--
-- The order was placed on 2026-08-25 with no fabric and upgraded to EMBRACE on
-- 2026-11-25. The EMBRACE rule starts on 2026-10-01 and is read by SO date, so
-- it does not fire on the order. The credit counts the order once under the rule
-- in the period that contains credited_on. It adds the KPI amount only: the
-- order's product sales stay in the period of its SO date, unchanged.
--
-- The report shows it; the RM 50 itself is paid once, through Venture Portal
-- (owner 2026-12-27).
--
-- so_doc_no is a Houzs order and staff_id a Houzs staff id, both in ANOTHER
-- database, so neither has an FK. A credit is not taken back by itself when its
-- order is cancelled: remove the row.
--
-- Additive. It MUST be applied before the API that reads it is deployed: the
-- Commission page stops with an error when the list cannot be read.
--
-- Reverse:
--   DROP TABLE IF EXISTS public.hr_kpi_order_credits;

CREATE TABLE IF NOT EXISTS public.hr_kpi_order_credits (
  so_doc_no    text NOT NULL,
  kpi_item_id  uuid NOT NULL REFERENCES public.hr_item_kpi(id),
  staff_id     text NOT NULL,
  credited_on  date NOT NULL,
  reason       text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (so_doc_no, kpi_item_id)
);

-- Reached only through apps/api/src/routes/commission.ts on the service-role
-- client: RLS on, no policies.
ALTER TABLE public.hr_kpi_order_credits ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.hr_kpi_order_credits IS
  'An item KPI credited to one named order its rule does not reach, paid in the period containing credited_on. (0236, 2026-12-25)';

INSERT INTO public.hr_kpi_order_credits (so_doc_no, kpi_item_id, staff_id, credited_on, reason)
SELECT '2990-SO-2608-046', k.id, '33dca163-eec0-c88e-8e23-db80ee72fec5', DATE '2026-11-25',
       'Upgraded to EMBRACE on 2026-11-25. Paid once, through Venture Portal'
  FROM public.hr_item_kpi k
 WHERE k.id = '3db3fc19-2e05-40d1-b90c-3a8f2b650d6e'
ON CONFLICT DO NOTHING;
