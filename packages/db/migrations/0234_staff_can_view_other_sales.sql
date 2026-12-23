-- 0234 — staff.can_view_other_sales: the permission an admin grants so a
-- salesperson can see, open, process and download other salespersons' Sales
-- Orders. Default false: nobody has it until an admin sets it.
-- Additive, nullable-free, no backfill needed.
ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS can_view_other_sales boolean NOT NULL DEFAULT false;
