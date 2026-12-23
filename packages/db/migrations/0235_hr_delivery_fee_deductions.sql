-- 0235 — delivery fees not collected on old orders, taken off the salesperson's
-- product sales (owner's list, confirmed 2026-12-23: 13 orders, RM 3,000).
--
-- The orders themselves do not change: no sales order, customer document, PO or
-- invoice is touched. OPEX > Commission takes the amount off the order's product
-- sales and shows it as service revenue, so commission and every target use the
-- figure after the deduction. An order listed here and later cancelled counts
-- nothing, deduction included.
--
-- so_doc_no is a Houzs order number in ANOTHER database, so it has no FK.
--
-- Additive. It MUST be applied before the API that reads it is deployed: the
-- Commission page stops with an error when the list cannot be read.
--
-- Reverse:
--   DROP TABLE IF EXISTS public.hr_delivery_fee_deductions;

CREATE TABLE IF NOT EXISTS public.hr_delivery_fee_deductions (
  so_doc_no     text PRIMARY KEY,
  amount_centi  integer NOT NULL CHECK (amount_centi > 0),
  reason        text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Reached only through apps/api/src/routes/commission.ts on the service-role
-- client: RLS on, no policies.
ALTER TABLE public.hr_delivery_fee_deductions ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.hr_delivery_fee_deductions IS
  'Delivery fee not collected on an old order, taken off its product sales in the commission report. (0235, 2026-12-23)';

INSERT INTO public.hr_delivery_fee_deductions (so_doc_no, amount_centi, reason) VALUES
  ('2990-SO-2611-145', 12500, 'Only half the delivery fee was collected'),
  ('2990-SO-2612-074', 25000, 'Delivery fee not collected'),
  ('2990-SO-2612-075', 25000, 'Delivery fee not collected'),
  ('2990-SO-2612-089', 25000, 'Delivery fee not collected'),
  ('2990-SO-2612-091', 25000, 'Delivery fee not collected'),
  ('2990-SO-2612-094', 25000, 'Delivery fee not collected'),
  ('2990-SO-2612-101', 25000, 'Delivery fee not collected'),
  ('2990-SO-2612-114', 25000, 'Delivery fee not collected'),
  ('2990-SO-2612-116', 25000, 'Delivery fee not collected'),
  ('2990-SO-2612-117', 12500, 'Second order of the same customer, delivery fee not collected'),
  ('2990-SO-2612-118', 25000, 'Delivery fee not collected'),
  ('2990-SO-2612-119', 25000, 'Delivery fee not collected'),
  ('2990-SO-2612-121', 25000, 'Delivery fee not collected')
ON CONFLICT (so_doc_no) DO NOTHING;
