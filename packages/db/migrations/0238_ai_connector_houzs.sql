-- 0238 — AI Connector: the session it works Houzs with (owner 2026-12-25: every button
-- of the POS, for a person's AI app too).
--
--   houzs_key     the session Houzs gave the connector for this person: it opens what
--                 the POS opens and nothing else. Sealed (AES-GCM, tied to this person)
--                 before it is written, so the row alone opens nothing.
--   houzs_key_at  when it was given.
--
-- NULL = none: the person's app is told to have them open the POS once. It is cleared,
-- and ended at Houzs, when their last app is disconnected or they are switched off.
--
-- Additive, and safe to run twice. Apply it BEFORE the API that reads these columns.
-- Reverse: ALTER TABLE public.ai_connector_people DROP COLUMN houzs_key, DROP COLUMN houzs_key_at;
-- ────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.ai_connector_people
  ADD COLUMN IF NOT EXISTS houzs_key    text,
  ADD COLUMN IF NOT EXISTS houzs_key_at timestamptz;
