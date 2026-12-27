-- 0237 — AI Connector: who may connect Claude or ChatGPT to 2990's, what it may
-- do for them, and everything it did (owner 2026-12-25).
--
--   ai_connector_settings     one row: paused or not, the level of anyone not set
--                             by name, and the tools switched off for everyone.
--   ai_connector_people       a person's own level (NULL = the default), and what
--                             Houzs last said that person may do.
--   ai_connector_sign_ins     one sign-in a person allowed: the app uses its code
--                             once, within five minutes. Nothing is written before
--                             a member of staff has answered.
--   ai_connector_connections  an app connected as a person.
--   ai_connector_keys         what that app signs its calls with, stored as SHA-256
--                             hashes only. Renewing adds a pair and lets the old
--                             one run out, so asking twice at once signs nobody out.
--   ai_connector_calls        every call an app made, written BEFORE it runs. A
--                             change waits here, unmade, for the person's yes, and
--                             keeps what it changed, before and after.
--   product_directory         the product list as Houzs last gave it, so a product
--                             can be found by its name. Houzs keeps the real one.
--                             on_pos: switched on in Modular, so sales can see it.
--
-- user_id is a Houzs users.id, in another database: no foreign key to a person.
--
-- Additive, and safe to run twice. Apply it BEFORE the API that reads these tables.
--
-- Reverse (nothing else reads them):
--   DROP TABLE ai_connector_calls, ai_connector_keys, ai_connector_connections,
--     ai_connector_sign_ins, ai_connector_people, ai_connector_settings, product_directory;
-- ────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.ai_connector_settings (
  id               smallint PRIMARY KEY DEFAULT 1,
  paused           boolean NOT NULL DEFAULT false,
  default_level    text NOT NULL DEFAULT 'off',
  tools_off        text[] NOT NULL DEFAULT '{}',
  updated_by_name  text,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_connector_settings_one_chk   CHECK (id = 1),
  CONSTRAINT ai_connector_settings_level_chk CHECK (default_level IN ('off', 'read', 'change'))
);
INSERT INTO public.ai_connector_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.ai_connector_people (
  user_id      integer PRIMARY KEY,
  name         text NOT NULL,
  title        text,
  level        text,
  set_by_name  text,
  set_at       timestamptz,
  facts        jsonb,
  facts_at     timestamptz,
  CONSTRAINT ai_connector_people_level_chk CHECK (level IN ('off', 'read', 'change'))
);

CREATE TABLE IF NOT EXISTS public.ai_connector_sign_ins (
  id              text PRIMARY KEY,
  client_id       text NOT NULL,
  app             text NOT NULL,
  redirect_uri    text NOT NULL,
  code_challenge  text NOT NULL,
  user_id         integer NOT NULL REFERENCES public.ai_connector_people (user_id),
  code_hash       text NOT NULL UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz
);

CREATE TABLE IF NOT EXISTS public.ai_connector_connections (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        integer NOT NULL REFERENCES public.ai_connector_people (user_id),
  client_id      text NOT NULL,
  app            text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  last_used_at   timestamptz,
  ended_at       timestamptz,
  ended_by_name  text
);
CREATE INDEX IF NOT EXISTS idx_ai_connector_connections_live ON public.ai_connector_connections (user_id) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS public.ai_connector_keys (
  hash           text PRIMARY KEY,
  connection_id  uuid NOT NULL REFERENCES public.ai_connector_connections (id) ON DELETE CASCADE,
  kind           text NOT NULL,
  expires_at     timestamptz NOT NULL,
  CONSTRAINT ai_connector_keys_kind_chk CHECK (kind IN ('access', 'refresh'))
);
CREATE INDEX IF NOT EXISTS idx_ai_connector_keys_connection ON public.ai_connector_keys (connection_id);
CREATE INDEX IF NOT EXISTS idx_ai_connector_keys_expires ON public.ai_connector_keys (expires_at);

CREATE TABLE IF NOT EXISTS public.ai_connector_calls (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  at             timestamptz NOT NULL DEFAULT now(),
  connection_id  uuid NOT NULL REFERENCES public.ai_connector_connections (id),
  user_id        integer NOT NULL,
  user_name      text NOT NULL,
  app            text NOT NULL,
  tool           text NOT NULL,
  kind           text NOT NULL,
  what           text NOT NULL DEFAULT '',
  status         text NOT NULL,
  note           text,
  ms             integer,
  change         jsonb,
  expires_at     timestamptz,
  decided_at     timestamptz,
  CONSTRAINT ai_connector_calls_kind_chk   CHECK (kind IN ('read', 'change')),
  CONSTRAINT ai_connector_calls_status_chk CHECK (status IN ('running', 'waiting', 'done', 'refused', 'failed', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS idx_ai_connector_calls_at ON public.ai_connector_calls (at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_connector_calls_user_at ON public.ai_connector_calls (user_id, at DESC);

CREATE TABLE IF NOT EXISTS public.product_directory (
  model_id  text PRIMARY KEY,
  code      text NOT NULL DEFAULT '',
  name      text NOT NULL,
  category  text NOT NULL,
  active    boolean NOT NULL,
  on_pos    boolean NOT NULL,
  read_at   timestamptz NOT NULL
);

-- Service role only: apps/api (lib/ai-connector.ts, lib/product-directory.ts) is the
-- one reader and writer. RLS with no policy refuses everyone else; the grants go
-- too, because these rows open the door for an AI app.
ALTER TABLE public.ai_connector_settings    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_connector_people      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_connector_sign_ins    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_connector_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_connector_keys        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_connector_calls       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_directory        ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_connector_settings, public.ai_connector_people, public.ai_connector_sign_ins,
  public.ai_connector_connections, public.ai_connector_keys, public.ai_connector_calls, public.product_directory FROM anon, authenticated;
