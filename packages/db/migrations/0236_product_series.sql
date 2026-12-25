-- 0236 — POS Marketing › Product story: the four series, and which one each
-- product belongs to.
--
-- Owner 2026-12-25. Products are sorted into 2990's Signature, 2990's Beyond and
-- 2990's Atelier, or Non-series — whatever their category or price. Until now a
-- series was only a number on a story, so a product without a story had none, and
-- the three names lived in the POS's code.
--
--   product_series          one row per series: the name, description, tone and
--                           features Marketing writes. The number is fixed, because
--                           1 / 2 / 3 each have a design of their own in the story
--                           screens; 0 is Non-series.
--   product_series_models   which series a product is in. No row = Non-series.
--                           model_id is a Houzs product_models id (another database:
--                           an opaque reference), with a name snapshot beside it.
--
-- product_stories.series is no longer read: a story follows its product's series.
-- The API still fills it with a valid 1–3, so the version before this one keeps
-- working if it has to be put back.
--
-- Additive, and safe to run twice. Apply it BEFORE the API that reads these tables.
--
-- Reverse (nothing else reads them):
--   DROP TABLE product_series_models; DROP TABLE product_series;
-- ────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.product_series (
  series           smallint PRIMARY KEY,
  name             text NOT NULL,
  description      text NOT NULL DEFAULT '',
  tone             text NOT NULL DEFAULT '',
  features         text NOT NULL DEFAULT '',
  updated_by       text,
  updated_by_name  text,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_series_series_chk CHECK (series IN (0, 1, 2, 3)),
  CONSTRAINT product_series_name_chk   CHECK (btrim(name) <> '')
);

CREATE TABLE IF NOT EXISTS public.product_series_models (
  model_id         text PRIMARY KEY,
  model_name       text NOT NULL,
  series           smallint NOT NULL REFERENCES public.product_series (series),
  updated_by       text,
  updated_by_name  text,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- Service role only: apps/api/src/routes/product-stories.ts is the one reader and
-- writer.
ALTER TABLE public.product_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_series_models ENABLE ROW LEVEL SECURITY;

COMMENT ON COLUMN public.product_stories.series IS
  'Not read since 0236: a story follows its product''s series (product_series_models).';

-- The owner's own words (2026-12-25). Tone and features are theirs to write.
INSERT INTO public.product_series (series, name, description) VALUES
  (1, '2990''s Signature',
$$2990's Signature is the collection that carries our name. It brings together the designs that define how we make furniture: timeless in design, made for everyday living, and built to the same 2990's standard in materials, workmanship and warranty.

Across the collection, from one piece to the next, the price stays the same: RM2,990. One clear price, so your attention can stay where it belongs: on finding the piece that suits your home.$$),
  (2, '2990''s Beyond',
$$2990's Beyond is a collection of designs that take one idea further; Be it a material chosen for the way it feels, a structure to showcase your sense of style or a function built around the way you live.

Every piece comes with a distinct feature, so you know exactly where its character lies. Made to the same 2990's standard, the collection is priced at RM3,990, reflecting what it takes to bring each of these details to life.$$),
  (3, '2990''s Atelier',
$$/əˈtɛlieɪ/ — the private studio where a design is first imagined, then shaped by hand.
The Atelier is our most considered work. Each piece begins with a point of view, and carries the story of where it came from and what brought it into being.

Every design is released in an edition of 99. Each piece is individually numbered and signed, and bears the quiet, unrepeatable marks of its making — no two exactly alike. From RM4,990. Each price set for one design alone, in honour of the time and care it was given.$$),
  (0, 'Non-series', '')
ON CONFLICT (series) DO NOTHING;

-- A product that already has a story keeps the series that story was given.
INSERT INTO public.product_series_models (model_id, model_name, series, updated_by, updated_by_name, updated_at)
SELECT model_id, model_name, series, updated_by, updated_by_name, updated_at
  FROM public.product_stories
 WHERE archived_at IS NULL
ON CONFLICT (model_id) DO NOTHING;
