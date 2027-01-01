-- 0241 — What is said of a product is written in Marketing View (the Venture Portal), and the POS reads it there.
--
-- Owner 2026-12-27. Marketing writes a product's spec, its story with the long page, photos and customers' homes, the series it is in,
-- and what each series says, in one place: Marketing View › Product. The POS shows it. Prices, combos, and which sizes, modules, legs
-- and fabrics are sold stay the POS's own; nothing of them comes from there.
--
-- HOW. Twice a minute pg_cron asks the portal: "I have put version X in: is there anything newer?" Nothing newer: 304, and that is all.
-- Else the products as they stand, and they go into the tables the story pages, the links, the PDF and the AI connector read already:
--   product_stories         a row keeps its id, and so do the links customers hold. One the portal takes back is archived ("This
--                           link is no longer open"); published again, the same row opens again, links and all.
--   product_series_models   the series a product is in.
--   product_series          what a series says: only the ones somebody wrote on there.
--   product_specs (new)     the spec: [{ name, text }], in its order.
-- What says already what the portal says is not written: at the switch nothing on a tablet changes but what was published there. What an
-- answer does not name stays as it is. Each product is put in by itself: one that fails waits and is tried again, the others are in.
--
-- THE SWITCH is products_from_marketing.since: set with the first answer that is put in. From then on nobody writes any of this here:
-- the database itself refuses it, in one sentence, whoever asks (an old page still open, an old tool of the connector's). Nothing written here is
-- lost by it: it happens only when all of it has reached the portal, and while nobody can write (the first answer takes the tables' locks);
-- and everything is copied to vp_feed.before_marketing first.
--
-- PRICES GO THE OTHER WAY, before and after. The POS tells the portal what a story of each series shows, and the price of a design that has
-- its own: product_own_prices (new; until now it stood inside the design's story).
--
-- 24 December's push of the stories (vp_feed.push_product_stories) was made on this database by hand; it is here too now, whole. Until the
-- switch it tells the stories, what the series say, which products stand in them, and the prices; after it the prices alone.
--
-- It starts switched OFF, and is safe to run twice. On:
--   UPDATE vp_feed.portal_products_state SET enabled = true;
-- A product of which there are customers' homes and no story (owner 2027-01-01, "In real homes") is given only to a POS that asks for
-- such products. It does once its screens can show them, and no longer does when this is false again; those products then go:
--   UPDATE vp_feed.portal_products_state SET homes = true;
-- Turning it back: docs/pos-sync/contract.md in the portal's repository, "The way back".
-- ────────────────────────────────────────────────────────────────────────────

CREATE SCHEMA IF NOT EXISTS vp_feed;
REVOKE ALL ON SCHEMA vp_feed FROM PUBLIC, anon, authenticated;

/* ── what the POS shows ───────────────────────────────────────────────────── */

CREATE TABLE IF NOT EXISTS public.products_from_marketing (
  id     boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- NULL: stories, series and their words are still written in the POS.
  since  timestamptz
);
INSERT INTO public.products_from_marketing (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.product_specs (
  model_id    text PRIMARY KEY,
  model_name  text NOT NULL,
  spec        jsonb NOT NULL CHECK (jsonb_typeof(spec) = 'array'),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.product_own_prices (
  model_id         text PRIMARY KEY,
  model_name       text NOT NULL,
  -- Whole RM.
  price            integer NOT NULL CHECK (price BETWEEN 1 AND 9999999),
  updated_by       text,
  updated_by_name  text,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.product_own_prices (model_id, model_name, price, updated_by, updated_by_name, updated_at)
SELECT s.model_id, s.model_name, (s.content ->> 'price')::integer, s.updated_by, s.updated_by_name, s.updated_at
  FROM public.product_stories s
 WHERE s.archived_at IS NULL AND s.content ->> 'price' ~ '^[1-9][0-9]{0,6}$'
   -- Since the switch the price is typed in product_own_prices itself; what a story still holds is old.
   AND EXISTS (SELECT 1 FROM public.products_from_marketing f WHERE f.since IS NULL)
ON CONFLICT (model_id) DO NOTHING;

-- Service role only: apps/api/src/routes/product-stories.ts is the one reader, and of the prices the one writer.
ALTER TABLE public.products_from_marketing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_specs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_own_prices ENABLE ROW LEVEL SECURITY;

/* ── what the POS tells the portal ────────────────────────────────────────── */

CREATE TABLE IF NOT EXISTS vp_feed.product_stories_state (
  id               boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled          boolean NOT NULL DEFAULT false,
  url              text NOT NULL,
  media_base       text NOT NULL,
  delivered_digest text,
  delivered_at     timestamptz,
  request_id       bigint,
  request_digest   text,
  requested_at     timestamptz,
  last_status      integer,
  last_error       text,
  last_failed_at   timestamptz
);
ALTER TABLE vp_feed.product_stories_state ENABLE ROW LEVEL SECURITY;
INSERT INTO vp_feed.product_stories_state (url, media_base)
VALUES ('https://venture-portal-chi.vercel.app/api/pos/v1/product-stories', 'https://api.2990shome.com/product-stories/media')
ON CONFLICT (id) DO NOTHING;

-- The key: made here, never shown. The portal has its SHA-256 alone.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'vp_product_stories_key') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'vp_product_stories_key', 'Venture Portal product stories push');
  END IF;
END $$;

-- What a story of each series shows, and the designs with a price of their own: the figures of priceOf (packages/shared/src/pos/story-model.ts).
CREATE OR REPLACE FUNCTION vp_feed.build_prices()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('series', '{"1": 2990, "2": 3990, "3": 4990}'::jsonb,
           'products', coalesce((SELECT jsonb_object_agg(p.model_id, p.price) FROM public.product_own_prices p), '{}'::jsonb))
$$;

-- Every live story, as a customer's link shows it: no draft, no staff name, no consent record, no home without its owner's consent.
CREATE OR REPLACE FUNCTION vp_feed.build_product_stories()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'modelId', s.model_id, 'modelName', s.model_name, 'category', s.category, 'series', nullif(m.series, 0),
           'price', CASE m.series WHEN 1 THEN 2990 WHEN 2 THEN 3990 WHEN 3 THEN coalesce((SELECT p.price FROM public.product_own_prices p WHERE p.model_id = s.model_id), 4990) END,
           'updatedAt', to_jsonb(s.updated_at),
           'content', jsonb_build_object(
             'hero', s.content -> 'hero',
             'items', coalesce((SELECT jsonb_agg(i.e - 'pics' ORDER BY i.o)
                                  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.content -> 'items') = 'array' THEN s.content -> 'items' ELSE '[]'::jsonb END) WITH ORDINALITY AS i(e, o)
                                 WHERE btrim(coalesce(i.e ->> 'name', '')) <> '' AND btrim(coalesce(i.e ->> 't', '')) <> ''), '[]'::jsonb),
             'homes', coalesce((SELECT jsonb_agg(h.e - 'okBy' - 'okAt' ORDER BY h.o)
                                  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.content -> 'homes') = 'array' THEN s.content -> 'homes' ELSE '[]'::jsonb END) WITH ORDINALITY AS h(e, o)
                                 WHERE (s.content -> 'homesOn') IS DISTINCT FROM 'false'::jsonb
                                   AND h.e -> 'ok' = 'true'::jsonb AND jsonb_typeof(h.e -> 'photo') = 'object'), '[]'::jsonb))) ORDER BY s.id), '[]'::jsonb)
    FROM public.product_stories s
    LEFT JOIN public.product_series_models m ON m.model_id = s.model_id
   WHERE s.archived_at IS NULL AND (s.content -> 'draft') IS DISTINCT FROM 'true'::jsonb
$$;

-- All it has to say now, but for the time.
CREATE OR REPLACE FUNCTION vp_feed.build_push()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('prices', vp_feed.build_prices())
      || CASE WHEN EXISTS (SELECT 1 FROM public.products_from_marketing f WHERE f.since IS NOT NULL) THEN '{}'::jsonb
         ELSE jsonb_build_object(
           'stories', vp_feed.build_product_stories(),
           'series', coalesce((SELECT jsonb_agg(jsonb_build_object('series', s.series, 'name', s.name, 'description', s.description, 'tone', s.tone, 'features', s.features) ORDER BY s.series)
                                 FROM public.product_series s WHERE s.series > 0), '[]'::jsonb),
           'seriesOf', coalesce((SELECT jsonb_object_agg(m.model_id, m.series) FROM public.product_series_models m WHERE m.series > 0), '{}'::jsonb)) END
$$;

-- Once a minute, and sent only when it says something else than the last delivery the portal took. A save in the POS cannot fail, or
-- wait, because of the portal.
CREATE OR REPLACE FUNCTION vp_feed.push_product_stories()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  st       vp_feed.product_stories_state;
  v_answer record;
  v_push   jsonb;
  v_digest text;
  v_key    text;
BEGIN
  SELECT * INTO st FROM vp_feed.product_stories_state WHERE id FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN 'busy'; END IF;

  -- The answer to the last one, before anything else is sent.
  IF st.request_id IS NOT NULL THEN
    SELECT r.status_code, r.timed_out, r.error_msg, left(r.content, 300) AS content INTO v_answer FROM net._http_response r WHERE r.id = st.request_id;
    IF NOT FOUND AND st.requested_at > now() - interval '5 minutes' THEN RETURN 'waiting'; END IF;
    IF v_answer.status_code BETWEEN 200 AND 299 THEN
      UPDATE vp_feed.product_stories_state SET delivered_digest = st.request_digest, delivered_at = now(), request_id = NULL,
        last_status = v_answer.status_code, last_error = NULL, last_failed_at = NULL WHERE id RETURNING * INTO st;
    ELSE
      UPDATE vp_feed.product_stories_state SET request_id = NULL, last_status = v_answer.status_code,
        last_error = coalesce(v_answer.error_msg, v_answer.content, 'no answer'), last_failed_at = now() WHERE id RETURNING * INTO st;
    END IF;
  END IF;

  IF NOT st.enabled THEN RETURN 'off'; END IF;
  v_push := vp_feed.build_push();
  v_digest := md5(v_push::text);
  IF v_digest = st.delivered_digest THEN RETURN 'unchanged'; END IF;
  -- Refused or unreachable: again every ten minutes, not every minute.
  IF st.last_failed_at > now() - interval '10 minutes' THEN RETURN 'later'; END IF;
  SELECT d.decrypted_secret INTO v_key FROM vault.decrypted_secrets d WHERE d.name = 'vp_product_stories_key';
  IF v_key IS NULL THEN RETURN 'no key'; END IF;

  UPDATE vp_feed.product_stories_state SET request_digest = v_digest, requested_at = now(), request_id = net.http_post(
      url := st.url,
      body := jsonb_build_object('snapshotAt', now(), 'mediaBase', st.media_base) || v_push,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-secret', v_key),
      timeout_milliseconds := 30000) WHERE id;
  RETURN 'sent';
END
$$;

/* ── what the POS reads ───────────────────────────────────────────────────── */

CREATE TABLE IF NOT EXISTS vp_feed.portal_products_state (
  id            boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled       boolean NOT NULL DEFAULT false,
  -- Ask for the products told by their customers' homes alone, too.
  homes         boolean NOT NULL DEFAULT false,
  url           text NOT NULL,
  -- The last answer that was put in: sent back with the next question, which tells the portal that it is there.
  version       text,
  request_id    bigint,
  requested_at  timestamptz,
  -- Before the switch: what the POS had said, all of it delivered, when it asked.
  asked_digest  text,
  -- When the portal answered last, and what went wrong since.
  heard_at      timestamptz,
  last_status   integer,
  last_error    text,
  failed_at     timestamptz
);
INSERT INTO vp_feed.portal_products_state (url) VALUES ('https://venture-portal-chi.vercel.app/api/pos/v1/products') ON CONFLICT (id) DO NOTHING;

-- Every product the portal gave, as it gave it. error: it could not be put in, and is tried again. gone: the portal took it back.
CREATE TABLE IF NOT EXISTS vp_feed.portal_products (
  model_id  text PRIMARY KEY,
  stamp     text NOT NULL,
  product   jsonb NOT NULL,
  error     text,
  gone      boolean NOT NULL DEFAULT false,
  put_at    timestamptz NOT NULL DEFAULT now()
);

-- The stories, the series and the products in them as the POS had them before the first answer.
CREATE TABLE IF NOT EXISTS vp_feed.before_marketing (
  what  text NOT NULL,
  key   text NOT NULL,
  was   jsonb NOT NULL,
  PRIMARY KEY (what, key)
);

ALTER TABLE vp_feed.portal_products_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE vp_feed.portal_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE vp_feed.before_marketing ENABLE ROW LEVEL SECURITY;

-- What a customer sees of a story, in one form, whoever wrote it: this says whether the one that stands there is the one that was given.
-- Without its ids, which each side gives its own, and without who said yes and when.
CREATE OR REPLACE FUNCTION vp_feed.story_face(p_content jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  WITH i AS (
    SELECT row_number() OVER (ORDER BY a.o) AS n, a.e ->> 'id' AS id, a.e, coalesce(a.e -> 'two' = 'true'::jsonb, false) AS two
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_content -> 'items') = 'array' THEN p_content -> 'items' ELSE '[]'::jsonb END) WITH ORDINALITY AS a(e, o)
     WHERE btrim(coalesce(a.e ->> 'name', ''), E' \t\r\n') <> '' AND btrim(coalesce(a.e ->> 't', ''), E' \t\r\n') <> ''
  )
  SELECT jsonb_build_object(
    'hero', p_content #> '{hero,key}',
    'items', coalesce((SELECT jsonb_agg(jsonb_build_array(btrim(i.e ->> 'name', E' \t\r\n'), btrim(coalesce(i.e ->> 'h', ''), E' \t\r\n'), btrim(i.e ->> 't', E' \t\r\n'), btrim(coalesce(i.e ->> 'f', ''), E' \t\r\n'),
                                i.e #> '{m,key}', i.two, CASE WHEN i.two THEN jsonb_build_array(btrim(coalesce(i.e ->> 'b1', '')), btrim(coalesce(i.e ->> 'b2', '')), i.e #> '{p1,key}') END) ORDER BY i.n)
                         FROM i), '[]'::jsonb),
    'sections', CASE WHEN jsonb_typeof(p_content -> 'sections') = 'array' THEN coalesce((
        SELECT jsonb_agg(jsonb_build_array(i.n, s.e -> 'own', btrim(coalesce(s.e ->> 'h', ''), E' \t\r\n'), btrim(coalesce(s.e ->> 't', ''), E' \t\r\n'), s.e #> '{m,key}', s.e -> 'lay',
                           coalesce(s.e -> 'tint' = 'true'::jsonb, false), coalesce(s.e -> 'hide' = 'true'::jsonb, false)) ORDER BY s.o)
          FROM jsonb_array_elements(p_content -> 'sections') WITH ORDINALITY AS s(e, o)
          LEFT JOIN i ON i.id = s.e ->> 'id' AND s.e -> 'own' IS NULL
         WHERE CASE WHEN s.e -> 'own' IS NULL THEN i.n IS NOT NULL ELSE (s.e -> 'hide') IS DISTINCT FROM 'true'::jsonb END), '[]'::jsonb) END,
    'homes', CASE WHEN (p_content -> 'homesOn') = 'false'::jsonb THEN '[]'::jsonb ELSE coalesce((
        SELECT jsonb_agg(jsonb_build_array(h.e #> '{photo,key}', h.e #>> '{photo,small}', nullif(nullif(h.e -> 'facts', 'null'::jsonb), '{}'::jsonb), btrim(coalesce(h.e ->> 'area', ''), E' \t\r\n'), btrim(coalesce(h.e ->> 'lay', ''), E' \t\r\n'), btrim(coalesce(h.e ->> 'say', ''), E' \t\r\n')) ORDER BY h.o)
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_content -> 'homes') = 'array' THEN p_content -> 'homes' ELSE '[]'::jsonb END) WITH ORDINALITY AS h(e, o)
         WHERE h.e -> 'ok' = 'true'::jsonb AND jsonb_typeof(h.e -> 'photo') = 'object'), '[]'::jsonb) END)
$$;

-- Does the story that was given stand here? A long page arranged here alone is no difference, so the switch leaves it as it is; the first
-- change of that story in Marketing View puts the page in order by itself again, or as it was arranged there.
CREATE OR REPLACE FUNCTION vp_feed.story_stands(p jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(p -> 'story') IS DISTINCT FROM 'object'
    THEN NOT EXISTS (SELECT 1 FROM public.product_stories s WHERE s.model_id = p ->> 'modelId' AND s.archived_at IS NULL AND (s.content -> 'draft') IS DISTINCT FROM 'true'::jsonb)
    ELSE EXISTS (SELECT 1 FROM public.product_stories s
                  WHERE s.model_id = p ->> 'modelId' AND s.archived_at IS NULL AND (s.content -> 'draft') IS DISTINCT FROM 'true'::jsonb
                    AND CASE WHEN p ->> 'series' IS NULL AND jsonb_typeof(p #> '{story,sections}') IS DISTINCT FROM 'array'
                             THEN vp_feed.story_face(s.content) - 'sections' = vp_feed.story_face(p -> 'story') - 'sections'
                             ELSE vp_feed.story_face(s.content) = vp_feed.story_face(p -> 'story') END) END
$$;

-- …and the whole product? series null: the portal does not say, and the POS keeps the one it has.
CREATE OR REPLACE FUNCTION vp_feed.product_stands(p jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT (p ->> 'series' IS NULL OR coalesce((SELECT m.series FROM public.product_series_models m WHERE m.model_id = p ->> 'modelId'), 0) = (p ->> 'series')::integer)
     AND coalesce((SELECT x.spec FROM public.product_specs x WHERE x.model_id = p ->> 'modelId'), '[]'::jsonb) = p -> 'spec'
     AND vp_feed.story_stands(p)
$$;

-- One product, put in: what stands already is not written.
CREATE OR REPLACE FUNCTION vp_feed.put_portal_product(p jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_model text := p ->> 'modelId';
  v_name  text := btrim(coalesce(p ->> 'modelName', ''));
  v_no    smallint := (p ->> 'series')::smallint;
  v_id    uuid;
BEGIN
  IF v_name = '' OR coalesce(v_no, 0) NOT BETWEEN 0 AND 3 OR jsonb_typeof(p -> 'spec') IS DISTINCT FROM 'array' OR coalesce(jsonb_typeof(p -> 'story'), '') NOT IN ('object', 'null') THEN
    RAISE EXCEPTION 'this product cannot be read';
  END IF;
  IF v_no IS DISTINCT FROM coalesce((SELECT m.series FROM public.product_series_models m WHERE m.model_id = v_model), 0) AND v_no IS NOT NULL THEN
    INSERT INTO public.product_series_models AS m (model_id, model_name, series, updated_by, updated_by_name)
    VALUES (v_model, v_name, v_no, 'venture-portal', 'Marketing View')
    ON CONFLICT (model_id) DO UPDATE SET model_name = excluded.model_name, series = excluded.series, updated_by = excluded.updated_by, updated_by_name = excluded.updated_by_name, updated_at = now();
  END IF;
  IF p -> 'spec' = '[]'::jsonb THEN
    DELETE FROM public.product_specs x WHERE x.model_id = v_model;
  ELSE
    INSERT INTO public.product_specs AS x (model_id, model_name, spec) VALUES (v_model, v_name, p -> 'spec')
    ON CONFLICT (model_id) DO UPDATE SET model_name = excluded.model_name, spec = excluded.spec, updated_at = now() WHERE (x.model_name, x.spec) IS DISTINCT FROM (excluded.model_name, excluded.spec);
  END IF;
  IF vp_feed.story_stands(p) THEN
    RETURN;
  END IF;
  IF jsonb_typeof(p -> 'story') = 'null' THEN
    UPDATE public.product_stories SET archived_at = now(), archived_by = 'venture-portal', archived_by_name = 'Marketing View'
     WHERE model_id = v_model AND archived_at IS NULL AND (content -> 'draft') IS DISTINCT FROM 'true'::jsonb;
    RETURN;
  END IF;
  -- The one that stands there, else the one the portal took back before: its links open again.
  SELECT s.id INTO v_id FROM public.product_stories s
   WHERE s.model_id = v_model AND (s.archived_at IS NULL OR s.archived_by = 'venture-portal') ORDER BY s.archived_at DESC NULLS FIRST LIMIT 1 FOR UPDATE;
  IF v_id IS NULL THEN
    INSERT INTO public.product_stories (model_id, model_name, category, series, content, created_by, created_by_name, updated_by, updated_by_name)
    VALUES (v_model, v_name, p ->> 'category', greatest(v_no, 1), (p -> 'story') || '{"draft": false}'::jsonb, 'venture-portal', 'Marketing View', 'venture-portal', 'Marketing View');
  ELSE
    UPDATE public.product_stories
       SET model_name = v_name, category = p ->> 'category', series = CASE WHEN v_no > 0 THEN v_no ELSE series END, content = (p -> 'story') || '{"draft": false}'::jsonb,
           updated_by = 'venture-portal', updated_by_name = 'Marketing View', updated_at = now(), archived_at = NULL, archived_by = NULL, archived_by_name = NULL
     WHERE id = v_id;
  END IF;
END
$$;

-- An answer, put in: { series: [{ series, name, description, tone, features }], products: [{ modelId, modelName, category, series, spec, story, stamp, … }], gone: [modelId] }.
CREATE OR REPLACE FUNCTION vp_feed.apply_portal_products(p_answer jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  p jsonb;
  g vp_feed.portal_products;
  v_gone text;
BEGIN
  PERFORM set_config('vp_feed.putting', 'on', true);
  IF EXISTS (SELECT 1 FROM public.products_from_marketing f WHERE f.since IS NULL) THEN
    DELETE FROM vp_feed.portal_products;
    DELETE FROM vp_feed.before_marketing;
    INSERT INTO vp_feed.before_marketing (what, key, was)
    SELECT 'product_stories', s.id::text, to_jsonb(s) FROM public.product_stories s
    UNION ALL SELECT 'product_series', s.series::text, to_jsonb(s) FROM public.product_series s
    UNION ALL SELECT 'product_series_models', m.model_id, to_jsonb(m) FROM public.product_series_models m;
    UPDATE public.products_from_marketing SET since = now() WHERE id;
  END IF;

  UPDATE public.product_series s
     SET name = w.name, description = w.description, tone = w.tone, features = w.features, updated_by = 'venture-portal', updated_by_name = 'Marketing View', updated_at = now()
    FROM jsonb_to_recordset(CASE WHEN jsonb_typeof(p_answer -> 'series') = 'array' THEN p_answer -> 'series' ELSE '[]'::jsonb END) AS w(series smallint, name text, description text, tone text, features text)
   WHERE s.series = w.series AND w.series > 0 AND btrim(w.name) <> '' AND (s.name, s.description, s.tone, s.features) IS DISTINCT FROM (w.name, w.description, w.tone, w.features);

  FOR p IN SELECT e FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_answer -> 'products') = 'array' THEN p_answer -> 'products' ELSE '[]'::jsonb END) e WHERE coalesce(e ->> 'modelId', '') <> '' LOOP
    SELECT * INTO g FROM vp_feed.portal_products x WHERE x.model_id = p ->> 'modelId';
    CONTINUE WHEN g.stamp = p ->> 'stamp' AND g.error IS NULL AND NOT g.gone;
    BEGIN
      PERFORM vp_feed.put_portal_product(p);
      IF NOT vp_feed.product_stands(p) THEN
        RAISE EXCEPTION 'it was put in, and something else stands there';
      END IF;
      INSERT INTO vp_feed.portal_products AS x (model_id, stamp, product) VALUES (p ->> 'modelId', coalesce(p ->> 'stamp', ''), p)
      ON CONFLICT (model_id) DO UPDATE SET stamp = excluded.stamp, product = excluded.product, error = NULL, gone = false, put_at = now();
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO vp_feed.portal_products AS x (model_id, stamp, product, error) VALUES (p ->> 'modelId', coalesce(p ->> 'stamp', ''), p, left(SQLERRM, 300))
      ON CONFLICT (model_id) DO UPDATE SET stamp = excluded.stamp, product = excluded.product, error = excluded.error, gone = false;
    END;
  END LOOP;

  -- Taken back. Also where nothing here says that the portal had given it: this database may have been put back from a backup since.
  FOR v_gone IN SELECT DISTINCT e FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_answer -> 'gone') = 'array' THEN p_answer -> 'gone' ELSE '[]'::jsonb END) e
            WHERE EXISTS (SELECT 1 FROM vp_feed.portal_products x WHERE x.model_id = e AND NOT x.gone)
               OR EXISTS (SELECT 1 FROM public.product_stories s WHERE s.model_id = e AND s.archived_at IS NULL)
               OR EXISTS (SELECT 1 FROM public.product_specs x WHERE x.model_id = e) LOOP
    UPDATE public.product_stories SET archived_at = now(), archived_by = 'venture-portal', archived_by_name = 'Marketing View' WHERE model_id = v_gone AND archived_at IS NULL;
    DELETE FROM public.product_specs x WHERE x.model_id = v_gone;
    UPDATE vp_feed.portal_products SET gone = true, error = NULL, put_at = now() WHERE model_id = v_gone;
  END LOOP;
  PERFORM set_config('vp_feed.putting', '', true);
END
$$;

-- One round: the answer to the last question first, then the next question.
CREATE OR REPLACE FUNCTION vp_feed.pull_portal_products()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  st       vp_feed.portal_products_state;
  v_answer record;
  v_body   jsonb;
  v_first  boolean;
  v_digest text;
  v_not    text;
  v_key    text;
BEGIN
  SELECT * INTO st FROM vp_feed.portal_products_state WHERE id FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN 'busy'; END IF;
  IF NOT st.enabled THEN
    UPDATE vp_feed.portal_products_state SET request_id = NULL WHERE id AND request_id IS NOT NULL;
    RETURN 'off';
  END IF;
  v_first := EXISTS (SELECT 1 FROM public.products_from_marketing f WHERE f.since IS NULL);

  IF st.request_id IS NOT NULL THEN
    SELECT r.status_code, r.error_msg, r.content INTO v_answer FROM net._http_response r WHERE r.id = st.request_id;
    IF NOT FOUND AND st.requested_at > now() - interval '2 minutes' THEN RETURN 'waiting'; END IF;
    IF v_answer.status_code = 200 THEN
      BEGIN
        v_body := v_answer.content::jsonb;
        IF coalesce(v_body ->> 'version', '') = '' OR jsonb_typeof(v_body -> 'products') IS DISTINCT FROM 'array' THEN
          RAISE EXCEPTION 'the answer has no version, or no products';
        END IF;
        IF v_first THEN
          -- It changes hands. Nobody saves a story while it does; whoever tries waits a moment, and is told where it is written now.
          LOCK TABLE public.product_stories, public.product_series, public.product_series_models, public.product_story_lists IN SHARE ROW EXCLUSIVE MODE;
        END IF;
        IF v_first AND md5(vp_feed.build_push()::text) IS DISTINCT FROM st.asked_digest THEN
          -- Something was written here since the portal was asked: it is told first, and asked again.
          UPDATE vp_feed.portal_products_state SET request_id = NULL WHERE id RETURNING * INTO st;
        ELSE
          PERFORM vp_feed.apply_portal_products(v_body);
          UPDATE vp_feed.portal_products_state SET version = v_body ->> 'version', request_id = NULL, heard_at = now(), last_status = 200, last_error = NULL, failed_at = NULL WHERE id RETURNING * INTO st;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        UPDATE vp_feed.portal_products_state SET request_id = NULL, last_status = 200, last_error = left(SQLERRM, 300), failed_at = now() WHERE id RETURNING * INTO st;
      END;
    ELSIF v_answer.status_code = 304 THEN
      UPDATE vp_feed.portal_products_state SET request_id = NULL, heard_at = now(), last_status = 304, last_error = NULL, failed_at = NULL WHERE id RETURNING * INTO st;
    ELSE
      UPDATE vp_feed.portal_products_state SET request_id = NULL, last_status = v_answer.status_code, failed_at = now(),
        last_error = coalesce(v_answer.error_msg, left(v_answer.content, 300), 'no answer') WHERE id RETURNING * INTO st;
    END IF;
  END IF;

  -- Refused or unreachable: again after two minutes. Everything stays as it stands meanwhile.
  IF st.failed_at > now() - interval '2 minutes' THEN RETURN 'later'; END IF;
  -- One that could not be put in is tried again — never before the switch: one left from an earlier time would be the switch itself.
  IF NOT v_first AND EXISTS (SELECT 1 FROM vp_feed.portal_products x WHERE x.error IS NOT NULL AND NOT x.gone) THEN
    PERFORM vp_feed.apply_portal_products(jsonb_build_object('products', (SELECT jsonb_agg(x.product) FROM vp_feed.portal_products x WHERE x.error IS NOT NULL AND NOT x.gone)));
  END IF;
  -- Until it has changed hands, the portal is asked once it has been told all that stands here.
  IF EXISTS (SELECT 1 FROM public.products_from_marketing f WHERE f.since IS NULL) THEN
    v_digest := md5(vp_feed.build_push()::text);
    IF NOT EXISTS (SELECT 1 FROM vp_feed.product_stories_state s WHERE s.delivered_digest = v_digest) THEN
      PERFORM vp_feed.push_product_stories();
      RETURN 'telling';
    END IF;
  END IF;
  SELECT d.decrypted_secret INTO v_key FROM vault.decrypted_secrets d WHERE d.name = 'vp_product_stories_key';
  IF v_key IS NULL THEN RETURN 'no key'; END IF;
  SELECT string_agg(x.model_id, ',' ORDER BY x.model_id) INTO v_not FROM vp_feed.portal_products x WHERE NOT v_first AND NOT x.gone AND x.error IS NOT NULL;
  UPDATE vp_feed.portal_products_state SET requested_at = now(), asked_digest = v_digest, request_id = net.http_get(
      url := st.url || coalesce('?' || nullif(concat_ws('&', 'not=' || v_not, CASE WHEN st.homes THEN 'homes=1' END), ''), ''),
      headers := jsonb_build_object('x-sync-secret', v_key) || CASE WHEN st.version IS NOT NULL THEN jsonb_build_object('If-None-Match', '"' || st.version || '"') ELSE '{}'::jsonb END,
      timeout_milliseconds := 20000) WHERE id;
  RETURN 'asked';
END
$$;

/* ── until then, a price typed in the story editor ────────────────────────── */

-- A design's own price is typed inside its story until the switch: it goes to product_own_prices with every save, and goes from there with
-- its story. What the portal's answers and the way back write (vp_feed.putting) is no typing, and leaves the prices alone.
CREATE OR REPLACE FUNCTION public.story_price_kept()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('vp_feed.putting', true), '') = 'on' OR NOT EXISTS (SELECT 1 FROM public.products_from_marketing f WHERE f.since IS NULL) THEN
    RETURN NULL;
  END IF;
  IF NEW.archived_at IS NULL AND NEW.content ->> 'price' ~ '^[1-9][0-9]{0,6}$' THEN
    INSERT INTO public.product_own_prices AS p (model_id, model_name, price, updated_by, updated_by_name)
    VALUES (NEW.model_id, NEW.model_name, (NEW.content ->> 'price')::integer, NEW.updated_by, NEW.updated_by_name)
    ON CONFLICT (model_id) DO UPDATE SET model_name = excluded.model_name, price = excluded.price, updated_by = excluded.updated_by, updated_by_name = excluded.updated_by_name, updated_at = now()
     WHERE p.price IS DISTINCT FROM excluded.price;
  ELSIF NEW.archived_at IS NULL OR NOT EXISTS (SELECT 1 FROM public.product_stories s WHERE s.model_id = NEW.model_id AND s.archived_at IS NULL) THEN
    DELETE FROM public.product_own_prices p WHERE p.model_id = NEW.model_id;
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.story_price_kept() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS story_price_kept ON public.product_stories;
CREATE TRIGGER story_price_kept AFTER INSERT OR UPDATE OF content, archived_at ON public.product_stories FOR EACH ROW EXECUTE FUNCTION public.story_price_kept();

/* ── nobody writes it here any more ───────────────────────────────────────── */

CREATE OR REPLACE FUNCTION public.written_in_marketing_view()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('vp_feed.putting', true), '') <> 'on' AND EXISTS (SELECT 1 FROM public.products_from_marketing f WHERE f.since IS NOT NULL) THEN
    RAISE EXCEPTION 'Written in Marketing View now.';
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.written_in_marketing_view() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['product_stories', 'product_series', 'product_series_models', 'product_story_lists'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS written_in_marketing_view ON public.%I', t);
    EXECUTE format('CREATE TRIGGER written_in_marketing_view BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.written_in_marketing_view()', t);
  END LOOP;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA vp_feed FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA vp_feed FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('vp_product_stories_push', '* * * * *', 'SELECT vp_feed.push_product_stories();');
-- pg_cron 1.5 and later take seconds. An older one: '* * * * *'; a change is then on the tablets within three minutes, not two.
SELECT cron.schedule('vp_portal_products_pull', '30 seconds', 'SELECT vp_feed.pull_portal_products();');
