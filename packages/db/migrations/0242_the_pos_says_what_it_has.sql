-- 0242 — The POS says in the address which answer of the portal it has put in.
--
-- Found on 2 January 2027, the night the POS began to read from Marketing View (0241). The portal stands behind Vercel, which answers
-- "304, nothing newer" at its own door when the tag of a question (If-None-Match) is the one of the answer, and hands the question on
-- without that tag. So the portal never heard that an answer had been put in: its half of the switch did not turn by itself, and Marketing
-- View went on saying that a change was on its way to the tablets.
--
-- ?have=<version> says it now. The tag still goes with the question: nothing newer stays a 304 without a word.
--
-- One function, as 0241 has it but for that one line. No table, no row and no right changes. Safe to run twice, and whether or not the
-- portal reads ?have yet. Run 0241 again, and this has to be run after it.
-- ────────────────────────────────────────────────────────────────────────────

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
      url := st.url || coalesce('?' || nullif(concat_ws('&', 'have=' || st.version, 'not=' || v_not, CASE WHEN st.homes THEN 'homes=1' END), ''), ''),
      headers := jsonb_build_object('x-sync-secret', v_key) || CASE WHEN st.version IS NOT NULL THEN jsonb_build_object('If-None-Match', '"' || st.version || '"') ELSE '{}'::jsonb END,
      timeout_milliseconds := 20000) WHERE id;
  RETURN 'asked';
END
$$;

REVOKE ALL ON FUNCTION vp_feed.pull_portal_products() FROM PUBLIC, anon, authenticated;
