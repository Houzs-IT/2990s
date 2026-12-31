-- 0240 — the database's own size and connections, for the health report to the
-- Houzs IT Hub (apps/api/src/lib/health-hub.ts). PostgREST has no size function,
-- so without this the hub shows 2990's capacity as "not watched".
--
-- Reads catalogue figures only, no table of ours. pg_stat_database.numbackends is
-- used for connections because pg_stat_activity hides other users' rows' details
-- from an ordinary role. Server only: the API calls it with the service role.
--
-- Additive, and safe to run twice. The API may be deployed before or after it:
-- until it is applied the capacity card is sent switched off.
-- Reverse: DROP FUNCTION public.hub_database_capacity();
-- ────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.hub_database_capacity()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT jsonb_build_object(
    'size_bytes', pg_database_size(current_database()),
    'connections', (SELECT coalesce(sum(numbackends), 0) FROM pg_stat_database),
    'max_connections', current_setting('max_connections')::int
  );
$$;

REVOKE ALL ON FUNCTION public.hub_database_capacity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hub_database_capacity() TO service_role;
