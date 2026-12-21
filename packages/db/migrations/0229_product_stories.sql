-- 0229 — POS Marketing › Product story: one story per Model, and the public
-- links customers open.
--
-- Owner 2026-12-21. Marketing writes a story for a Model (items with words and
-- a photo or video, the long page, photos from customers' homes); every sales
-- person shows it, and shares it by link or PDF.
--
--   product_stories         `content` is the whole story as JSON — the shape is
--                           the zod schema in apps/api/src/routes/product-stories.ts.
--                           Photos and videos are R2 keys inside it, never bytes.
--                           model_id is a Houzs product_models id (another
--                           database: an opaque reference), with name snapshots.
--   product_story_shares    one public link. Two per story at most in use: with
--                           and without the price, so a customer sent the one
--                           cannot turn it into the other.
--
--   product_story_lists     the item names suggested when Marketing adds items, one
--                           list per category (Marketing edits them; a category
--                           with no row uses the POS's starting list).
--
-- Nothing is hard-deleted: a story is archived, a link is revoked.
--
-- Reverse (nothing else reads these tables):
--   DROP TABLE product_story_lists; DROP TABLE product_story_shares; DROP TABLE product_stories;
-- ────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS product_stories (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  model_id          text NOT NULL,
  model_name        text NOT NULL,
  category          text NOT NULL,
  series            smallint NOT NULL,
  content           jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by        text,
  created_by_name   text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        text,
  updated_by_name   text,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  archived_at       timestamptz,
  archived_by       text,
  archived_by_name  text,
  CONSTRAINT product_stories_series_chk CHECK (series IN (1, 2, 3)),
  CONSTRAINT product_stories_name_chk   CHECK (btrim(model_name) <> '')
);

-- One live story per Model.
CREATE UNIQUE INDEX IF NOT EXISTS uq_product_stories_live_model
  ON product_stories (model_id)
  WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS product_story_shares (
  token             text PRIMARY KEY,
  story_id          uuid NOT NULL REFERENCES product_stories (id),
  show_price        boolean NOT NULL,
  created_by        text,
  created_by_name   text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  revoked_at        timestamptz,
  revoked_by        text
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_story_shares_live
  ON product_story_shares (story_id, show_price)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS product_story_lists (
  category          text PRIMARY KEY,
  groups            jsonb NOT NULL,
  updated_by        text,
  updated_by_name   text,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Service role only: the API is the one reader and writer.
ALTER TABLE product_stories ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_story_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_story_lists ENABLE ROW LEVEL SECURITY;
