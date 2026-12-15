-- ----------------------------------------------------------------------------
-- 0229 — PIN-lockout RPCs are server-only, and the lockout is atomic
--        (security audit 2026-12-15, S2990-02, Critical)
--        + the RPCs the API in this PR needs BEFORE it is deployed
--          (campaign-promo release that only frees RESERVED claims — review
--          of #890, S4)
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
--      count goes up first (the row is locked FOR UPDATE), and a correct PIN
--      refunds via pin_attempt_reset.
--   3. ESCALATING LOCKOUT (review of #890, M3). 5 tries per 60 s alone still
--      allows ~7,200 guesses per staff per day (~78% odds of hitting one of
--      30 staff within a week against a 10^6 keyspace). Now:
--        · failures also count against a 24-hour budget that does NOT reset
--          when the short window expires, and a correct PIN refunds only the
--          attempt it spent — it does not wipe the budget;
--        · each short-window lockout doubles the next one (60 s, 2 m, 4 m …);
--        · once the 24-hour budget (default 15 attempts) is spent the staff
--          member is HARD-LOCKED until an admin unlocks them
--          (POST /admin/staff/:id/pin-unlock, or a PIN reset) —
--          pin_attempt_unlock().
--      Worst case is now 15 guesses per staff per day: 30 staff × 7 days ×
--      15 = 3,150 guesses, ~0.3% of the keyspace in a week.
--      Trade-off: anyone who knows a staff id can hard-lock that member with
--      15 wrong PINs (a nuisance, not a breach); the edge rate limit on
--      /pos/pin-login (see the PR rollout notes) bounds that too.
--
--   4. release_campaign_promo(id, reason, p_only_reserved) — a 3-argument
--      overload. With p_only_reserved = true the UPDATE itself requires
--      status = 'RESERVED', so a non-admin cannot release a voucher that was
--      confirmed (APPLIED) between a read and the release. The 2-argument
--      0212 function is unchanged.
--
-- ROLLOUT. Apply this BEFORE deploying the API in this PR: the API calls
-- pin_attempt_consume and fails CLOSED (429) if it is missing — there is no
-- fallback any more. The currently deployed Worker keeps working once this is
-- applied, because pin_attempt_check / _fail / _reset stay callable by
-- service_role (and now respect the hard lock and the 24-hour budget too).
--
-- Idempotent: ADD COLUMN IF NOT EXISTS + CREATE OR REPLACE + REVOKE/GRANT.
-- ----------------------------------------------------------------------------

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE pos_pin_attempts
  ADD COLUMN IF NOT EXISTS day_count      INTEGER     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS day_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS lockouts       INTEGER     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hard_locked_at TIMESTAMPTZ;

-- An earlier draft of this migration had a 3-argument consume; drop it so
-- only one signature exists.
DROP FUNCTION IF EXISTS pin_attempt_consume(UUID, INT, INT);

CREATE OR REPLACE FUNCTION pin_attempt_consume(
  p_staff_id UUID, p_max INT, p_window_seconds INT, p_daily_max INT DEFAULT 15)
RETURNS TABLE(allowed BOOLEAN, retry_after INT, remaining INT, locked BOOLEAN)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r pos_pin_attempts%ROWTYPE;
BEGIN
  -- pos_pin_attempts.staff_id references staff(id). An unknown id is not an
  -- error here: the caller answers it with the same generic 401 as any other
  -- non-loginnable staff, so the lockout must not turn it into a 500/429.
  IF NOT EXISTS (SELECT 1 FROM staff WHERE id = p_staff_id) THEN
    RETURN QUERY SELECT TRUE, 0, p_max, FALSE;
    RETURN;
  END IF;

  INSERT INTO pos_pin_attempts (staff_id, count, reset_at)
  VALUES (p_staff_id, 0, NOW())
  ON CONFLICT (staff_id) DO NOTHING;

  -- Serialise every attempt for this staff member on the row lock.
  SELECT * INTO r FROM pos_pin_attempts WHERE staff_id = p_staff_id FOR UPDATE;

  IF r.hard_locked_at IS NOT NULL THEN
    RETURN QUERY SELECT FALSE, 86400, 0, TRUE;
    RETURN;
  END IF;

  -- The 24-hour budget runs from the first attempt of the day.
  IF r.day_started_at <= NOW() - INTERVAL '24 hours' THEN
    r.day_count := 0; r.day_started_at := NOW(); r.lockouts := 0;
  END IF;

  -- Inside a short-window lockout: refuse without counting.
  IF r.count >= p_max AND r.reset_at > NOW() THEN
    UPDATE pos_pin_attempts SET day_count = r.day_count, day_started_at = r.day_started_at,
           lockouts = r.lockouts WHERE staff_id = p_staff_id;
    RETURN QUERY SELECT FALSE, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (r.reset_at - NOW())))::INT), 0, FALSE;
    RETURN;
  END IF;

  -- Daily budget spent: hard lock until an admin unlocks.
  IF r.day_count >= p_daily_max THEN
    UPDATE pos_pin_attempts SET hard_locked_at = NOW(), day_count = r.day_count,
           day_started_at = r.day_started_at WHERE staff_id = p_staff_id;
    RETURN QUERY SELECT FALSE, 86400, 0, TRUE;
    RETURN;
  END IF;

  -- A new short window once the previous one has run out.
  IF r.reset_at <= NOW() THEN
    r.count := 0; r.reset_at := NOW() + make_interval(secs => p_window_seconds);
  END IF;

  r.count     := r.count + 1;
  r.day_count := r.day_count + 1;
  IF r.count >= p_max THEN
    -- This attempt fills the window: the lockout that follows escalates with
    -- each one today — 60 s, 120 s, 240 s … (capped at 2^10 windows).
    r.lockouts := r.lockouts + 1;
    r.reset_at := NOW() + make_interval(secs => p_window_seconds * (2 ^ LEAST(r.lockouts - 1, 10))::INT);
  END IF;
  UPDATE pos_pin_attempts SET count = r.count, reset_at = r.reset_at, lockouts = r.lockouts,
         day_count = r.day_count, day_started_at = r.day_started_at WHERE staff_id = p_staff_id;
  RETURN QUERY SELECT TRUE, 0, GREATEST(0, LEAST(p_max - r.count, p_daily_max - r.day_count)), FALSE;
END;
$$;

COMMENT ON FUNCTION pin_attempt_consume(UUID, INT, INT, INT) IS
  'Atomically spend one PIN attempt (short window + escalating lockout + 24 h '
  'budget with hard lock). S2990-02 / review M3, 0229. Service-role only.';

-- Success: refund the attempt that was just spent. Deliberately does NOT clear
-- the 24-hour budget or the escalation — only an admin unlock does.
CREATE OR REPLACE FUNCTION pin_attempt_reset(p_staff_id UUID)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE pos_pin_attempts
     SET count = 0, day_count = GREATEST(day_count - 1, 0)
   WHERE staff_id = p_staff_id AND hard_locked_at IS NULL;
$$;

-- Admin unlock (and PIN reset): forget everything about this staff member.
CREATE OR REPLACE FUNCTION pin_attempt_unlock(p_staff_id UUID)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM pos_pin_attempts WHERE staff_id = p_staff_id;
$$;

-- The 0119 pair, kept for the Worker that is live while this rolls out; they
-- now honour the hard lock and the 24-hour budget as well.
CREATE OR REPLACE FUNCTION pin_attempt_check(p_staff_id UUID, p_max INT)
RETURNS TABLE(allowed BOOLEAN, retry_after INT, remaining INT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r pos_pin_attempts%ROWTYPE;
BEGIN
  SELECT * INTO r FROM pos_pin_attempts WHERE staff_id = p_staff_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT TRUE, 0, p_max;
  ELSIF r.hard_locked_at IS NOT NULL
     OR (r.day_count >= 15 AND r.day_started_at > NOW() - INTERVAL '24 hours') THEN
    RETURN QUERY SELECT FALSE, 86400, 0;
  ELSIF r.reset_at <= NOW() THEN
    RETURN QUERY SELECT TRUE, 0, p_max;
  ELSIF r.count >= p_max THEN
    RETURN QUERY SELECT FALSE, CEIL(EXTRACT(EPOCH FROM (r.reset_at - NOW())))::INT, 0;
  ELSE
    RETURN QUERY SELECT TRUE, 0, (p_max - r.count);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION pin_attempt_fail(p_staff_id UUID, p_window_seconds INT)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO pos_pin_attempts AS a (staff_id, count, reset_at, day_count, day_started_at)
  VALUES (p_staff_id, 1, NOW() + make_interval(secs => p_window_seconds), 1, NOW())
  ON CONFLICT (staff_id) DO UPDATE SET
    count          = CASE WHEN a.reset_at <= NOW() THEN 1 ELSE a.count + 1 END,
    reset_at       = CASE WHEN a.reset_at <= NOW() THEN NOW() + make_interval(secs => p_window_seconds)
                          ELSE a.reset_at END,
    day_count      = CASE WHEN a.day_started_at <= NOW() - INTERVAL '24 hours' THEN 1 ELSE a.day_count + 1 END,
    day_started_at = CASE WHEN a.day_started_at <= NOW() - INTERVAL '24 hours' THEN NOW() ELSE a.day_started_at END;
$$;

REVOKE ALL ON FUNCTION pin_attempt_check(UUID, INT)             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pin_attempt_fail(UUID, INT)              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pin_attempt_reset(UUID)                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pin_attempt_unlock(UUID)                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pin_attempt_consume(UUID, INT, INT, INT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION pin_attempt_check(UUID, INT)             TO service_role;
GRANT EXECUTE ON FUNCTION pin_attempt_fail(UUID, INT)              TO service_role;
GRANT EXECUTE ON FUNCTION pin_attempt_reset(UUID)                  TO service_role;
GRANT EXECUTE ON FUNCTION pin_attempt_unlock(UUID)                 TO service_role;
GRANT EXECUTE ON FUNCTION pin_attempt_consume(UUID, INT, INT, INT) TO service_role;

-- Campaign-promo release with the RESERVED-only rule inside the UPDATE.
CREATE OR REPLACE FUNCTION release_campaign_promo(
  p_redemption_id uuid,
  p_reason        text,
  p_only_reserved boolean
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_campaign_id uuid;
BEGIN
  UPDATE campaign_promo_redemptions
     SET status = 'RELEASED', released_at = now(), release_reason = p_reason, updated_at = now()
   WHERE id = p_redemption_id
     AND status <> 'RELEASED'
     AND (NOT p_only_reserved OR status = 'RESERVED')
  RETURNING campaign_id INTO v_campaign_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE campaign_promos
     SET stock_used = GREATEST(0, stock_used - 1), updated_at = now()
   WHERE id = v_campaign_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION release_campaign_promo(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION release_campaign_promo(uuid, text, boolean) TO service_role;

-- Belt and braces: the table itself. 0119 enabled RLS with no policies; also
-- drop any table privilege a client role might hold, so a future accidental
-- policy cannot reopen it.
REVOKE ALL ON TABLE pos_pin_attempts FROM anon, authenticated;

COMMIT;
