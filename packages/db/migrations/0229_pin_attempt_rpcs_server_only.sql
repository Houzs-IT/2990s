-- ----------------------------------------------------------------------------
-- 0229 — PIN-lockout RPCs are server-only, and the lockout is atomic
--        (security audit 2026-12-15, S2990-02, Critical)
--
-- THE HOLE. 0119 created pin_attempt_check / _fail / _reset as SECURITY DEFINER
-- functions in `public` and never revoked EXECUTE. Postgres grants EXECUTE on a
-- new function to PUBLIC, and Supabase additionally grants it to `anon` and
-- `authenticated`. The anon key is public (it ships in the bundles), so anyone
-- could POST /rest/v1/rpc/pin_attempt_reset between guesses on
-- /pos/pin-login and never be locked out: 10^6 PINs in hours, then a full
-- staff session.
--
-- THE FIX.
--   1. EXECUTE on every pin_attempt_* function is revoked from PUBLIC, anon and
--      authenticated, and granted to service_role only. The Worker's limiter
--      (apps/api/src/lib/pin-rate-limit.ts) calls them with the service-role
--      key, so it keeps working; nothing else may call them.
--   2. pin_attempt_consume(): spend one attempt and decide in ONE statement.
--      The old check → verify → fail sequence was check-then-act, so N
--      concurrent guesses all passed the check before any was counted. Now the
--      count goes up first (INSERT … ON CONFLICT DO UPDATE … RETURNING, which
--      takes the row lock), and a correct PIN refunds via pin_attempt_reset.
--
-- ROLLOUT. Safe to apply before or after the API deploy:
--   · API first, migration later: the limiter sees PGRST202 for the missing
--     consume function and falls back to the 0119 pair (still fail-closed).
--   · Migration first: the 0119 pair stays callable by service_role, so the
--     currently deployed Worker keeps working.
--
-- Idempotent: CREATE OR REPLACE + REVOKE/GRANT can be re-run.
-- ----------------------------------------------------------------------------

BEGIN;

CREATE OR REPLACE FUNCTION pin_attempt_consume(p_staff_id UUID, p_max INT, p_window_seconds INT)
RETURNS TABLE(allowed BOOLEAN, retry_after INT, remaining INT)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count    INT;
  v_reset_at TIMESTAMPTZ;
BEGIN
  -- pos_pin_attempts.staff_id references staff(id). An unknown id is not an
  -- error here: the caller answers it with the same generic 401 as any other
  -- non-loginnable staff, so the lockout must not turn it into a 500/429.
  IF NOT EXISTS (SELECT 1 FROM staff WHERE id = p_staff_id) THEN
    RETURN QUERY SELECT TRUE, 0, p_max;
    RETURN;
  END IF;

  INSERT INTO pos_pin_attempts AS a (staff_id, count, reset_at)
  VALUES (p_staff_id, 1, NOW() + make_interval(secs => p_window_seconds))
  ON CONFLICT (staff_id) DO UPDATE SET
    count    = CASE WHEN a.reset_at <= NOW() THEN 1 ELSE a.count + 1 END,
    reset_at = CASE WHEN a.reset_at <= NOW() THEN NOW() + make_interval(secs => p_window_seconds)
                    ELSE a.reset_at END
  RETURNING a.count, a.reset_at INTO v_count, v_reset_at;

  IF v_count > p_max THEN
    RETURN QUERY SELECT FALSE, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_reset_at - NOW())))::INT), 0;
  ELSE
    RETURN QUERY SELECT TRUE, 0, (p_max - v_count);
  END IF;
END;
$$;

COMMENT ON FUNCTION pin_attempt_consume(UUID, INT, INT) IS
  'Atomically spend one PIN attempt for a staff member and report whether it may '
  'proceed (S2990-02, 0229). Service-role only.';

REVOKE ALL ON FUNCTION pin_attempt_check(UUID, INT)        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pin_attempt_fail(UUID, INT)         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pin_attempt_reset(UUID)             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pin_attempt_consume(UUID, INT, INT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION pin_attempt_check(UUID, INT)        TO service_role;
GRANT EXECUTE ON FUNCTION pin_attempt_fail(UUID, INT)         TO service_role;
GRANT EXECUTE ON FUNCTION pin_attempt_reset(UUID)             TO service_role;
GRANT EXECUTE ON FUNCTION pin_attempt_consume(UUID, INT, INT) TO service_role;

-- Belt and braces: the table itself. 0119 enabled RLS with no policies; also
-- drop any table privilege a client role might hold, so a future accidental
-- policy cannot reopen it.
REVOKE ALL ON TABLE pos_pin_attempts FROM anon, authenticated;

COMMIT;
