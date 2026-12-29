-- =============================================================================
-- ArkaTasks 1.0.9: the owner's phone page and its alert "New check-in today".
-- Run it once in Supabase -> SQL Editor. Safe to re-run. Without it the desktop app works as
-- before, only the phone page does not.
-- New databases get the same from schema.sql.
--
-- Adds three tables in app_private and the functions below. The API cannot reach the tables.
-- Every function first checks that the caller is an admin. Changes no policy (RLS), no
-- existing table and no data.
--
-- To undo it:
--   DROP FUNCTION IF EXISTS public.phone_day(), public.phone_alert_seen(TEXT),
--     public.phone_subscribe(TEXT, TEXT, TEXT), public.phone_unsubscribe(TEXT),
--     public.phone_synced(INT), public.phone_last_sync(), public.phone_alerts_take(),
--     public.phone_alerts_done(TEXT[], TEXT[], TEXT[]);
--   DROP FUNCTION IF EXISTS app_private.phone_new_check_ins(), app_private.italy_today();
--   DROP TABLE IF EXISTS app_private.phone_alerts, app_private.phone_subscriptions,
--     app_private.phone_sync;
-- =============================================================================
BEGIN;

-- The phones that want alerts. A row is the address that Apple or Google gave to one phone.
CREATE TABLE IF NOT EXISTS app_private.phone_subscriptions (
  endpoint TEXT PRIMARY KEY CHECK (endpoint LIKE 'https://%' AND length(endpoint) <= 1000),
  p256dh TEXT NOT NULL CHECK (length(p256dh) BETWEEN 80 AND 100),
  auth TEXT NOT NULL CHECK (length(auth) BETWEEN 16 AND 40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One row for each check-in that was added on the day itself. Two computers that find the
-- same one still make one alert.
CREATE TABLE IF NOT EXISTS app_private.phone_alerts (
  day DATE NOT NULL,
  job_id TEXT NOT NULL,
  -- Somebody is sending it now. A sender that never came back loses it after two minutes.
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  -- The owner pressed OK.
  seen_at TIMESTAMPTZ,
  PRIMARY KEY (day, job_id)
);

-- The last sync with Krossbooking of any computer.
CREATE TABLE IF NOT EXISTS app_private.phone_sync (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  synced_at TIMESTAMPTZ NOT NULL,
  -- Accounts that failed in it.
  failed INT NOT NULL DEFAULT 0
);

REVOKE ALL ON app_private.phone_subscriptions, app_private.phone_alerts,
  app_private.phone_sync FROM PUBLIC, anon, authenticated;

-- The company works in Italy, whatever clock a computer or a phone has.
CREATE OR REPLACE FUNCTION app_private.italy_today()
RETURNS DATE
LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT (NOW() AT TIME ZONE 'Europe/Rome')::date $$;

-- Today's cleanings whose check-in of today came after the place was already in the plan.
-- The desktop app sets check_in_added_at when it finds one.
CREATE OR REPLACE FUNCTION app_private.phone_new_check_ins()
RETURNS TABLE (job_id TEXT, place TEXT, check_in_time TEXT, is_cleaned BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT j ->> 'id', btrim(j ->> 'place_name'), j -> 'krossbooking' ->> 'check_in_time',
         COALESCE(j ->> 'status', '') = 'completed'
  FROM public.app_state s
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.payload -> 'jobs', '[]'::jsonb)) j
  WHERE s.id = 'main'
    AND j ->> 'date' = app_private.italy_today()::text
    AND COALESCE(j ->> 'status', '') <> 'cancelled'
    AND j -> 'krossbooking' ->> 'check_in_date' = app_private.italy_today()::text
    AND COALESCE(j -> 'krossbooking' ->> 'check_in_added_at', '') <> ''
    AND j -> 'krossbooking' -> 'listed_on' ? app_private.italy_today()::text
$$;

-- What the phone page shows: today's places, as the dashboard has them.
CREATE OR REPLACE FUNCTION public.phone_day()
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today TEXT := app_private.italy_today()::text;
  data JSONB;
  new_jobs TEXT[];
BEGIN
  PERFORM app_private.require_admin();
  SELECT s.payload INTO data FROM public.app_state s WHERE s.id = 'main';
  -- Read once: the whole plan of the company is one large document.
  SELECT COALESCE(array_agg(n.job_id), ARRAY[]::TEXT[]) INTO new_jobs
  FROM app_private.phone_new_check_ins() n
  WHERE NOT n.is_cleaned AND NOT EXISTS (
    SELECT 1 FROM app_private.phone_alerts seen
    WHERE seen.day = today::date AND seen.job_id = n.job_id AND seen.seen_at IS NOT NULL);
  RETURN jsonb_build_object(
    'day', today,
    'company', NULLIF(btrim(data -> 'settings' ->> 'company_name'), ''),
    'syncedAt', (SELECT p.synced_at FROM app_private.phone_sync p),
    'failed', COALESCE((SELECT p.failed FROM app_private.phone_sync p), 0),
    'places', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'jobId', best.j ->> 'id',
        'name', btrim(best.j ->> 'place_name'),
        'singleBeds', COALESCE(best.j -> 'single_beds', '0'::jsonb),
        'doubleBeds', COALESCE(best.j -> 'double_beds', '0'::jsonb),
        'isCleaned', COALESCE(best.j ->> 'status', '') = 'completed',
        'isKrossbooking', best.is_listed,
        'checkOut', CASE WHEN best.is_listed THEN best.j -> 'krossbooking' ->> 'check_out' END,
        'checkInDate', CASE WHEN best.is_listed THEN best.j -> 'krossbooking' ->> 'check_in_date' END,
        'checkInTime', CASE WHEN best.is_listed THEN best.j -> 'krossbooking' ->> 'check_in_time' END,
        'guests', CASE WHEN best.is_listed THEN best.j -> 'krossbooking' -> 'guests' END,
        'cleaners', (
          SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'name', COALESCE(NULLIF(btrim(e ->> 'name'), ''), a ->> 'employee_name'),
            'color', e ->> 'color_code') ORDER BY a_position), '[]'::jsonb)
          FROM jsonb_array_elements(COALESCE(best.j -> 'job_assignments', '[]'::jsonb))
            WITH ORDINALITY AS x(a, a_position)
          LEFT JOIN LATERAL (
            SELECT emp FROM jsonb_array_elements(COALESCE(data -> 'employees', '[]'::jsonb)) emp
            WHERE emp ->> 'id' = a ->> 'employee_id' LIMIT 1
          ) found(e) ON TRUE),
        'isNew', best.j ->> 'id' = ANY (new_jobs)
      ))
      FROM (
        -- One cleaning for each place: the one with a cleaner before the one without.
        SELECT DISTINCT ON (j ->> 'property_id') j, listed.is_listed
        FROM jsonb_array_elements(COALESCE(data -> 'jobs', '[]'::jsonb)) j
        CROSS JOIN LATERAL (SELECT
          COALESCE(j -> 'krossbooking' -> 'listed_on' ? today, FALSE) AS is_listed,
          jsonb_array_length(COALESCE(j -> 'job_assignments', '[]'::jsonb)) > 0 AS has_cleaner
        ) listed
        WHERE j ->> 'date' = today
          AND COALESCE(j ->> 'status', '') <> 'cancelled'
          AND (listed.is_listed OR listed.has_cleaner)
        ORDER BY j ->> 'property_id', listed.has_cleaner DESC, listed.is_listed DESC
      ) best), '[]'::jsonb));
END;
$$;

-- The owner pressed OK on the red card. Also when the alert itself was never sent.
CREATE OR REPLACE FUNCTION public.phone_alert_seen(p_job TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_admin();
  INSERT INTO app_private.phone_alerts (day, job_id, seen_at)
  SELECT app_private.italy_today(), n.job_id, NOW()
  FROM app_private.phone_new_check_ins() n WHERE n.job_id = p_job
  ON CONFLICT (day, job_id) DO UPDATE SET seen_at = NOW();
END;
$$;

CREATE OR REPLACE FUNCTION public.phone_subscribe(p_endpoint TEXT, p_p256dh TEXT, p_auth TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_admin();
  INSERT INTO app_private.phone_subscriptions (endpoint, p256dh, auth)
  VALUES (p_endpoint, p_p256dh, p_auth)
  ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth;
END;
$$;

CREATE OR REPLACE FUNCTION public.phone_unsubscribe(p_endpoint TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_admin();
  DELETE FROM app_private.phone_subscriptions s WHERE s.endpoint = p_endpoint;
END;
$$;

-- A computer has read Krossbooking. p_failed: accounts that did not work.
CREATE OR REPLACE FUNCTION public.phone_synced(p_failed INT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_admin();
  INSERT INTO app_private.phone_sync (id, synced_at, failed)
  VALUES (1, NOW(), GREATEST(COALESCE(p_failed, 0), 0))
  ON CONFLICT (id) DO UPDATE SET synced_at = EXCLUDED.synced_at, failed = EXCLUDED.failed;
END;
$$;

-- So that two computers do not both read Krossbooking every 15 minutes. NULL: no good sync yet.
CREATE OR REPLACE FUNCTION public.phone_last_sync()
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_admin();
  RETURN (SELECT p.synced_at FROM app_private.phone_sync p WHERE p.failed = 0);
END;
$$;

-- The alerts to send now, and the phones to send them to. What is given out is claimed, so
-- that nobody else sends it too. Nothing is claimed while there is no phone.
CREATE OR REPLACE FUNCTION public.phone_alerts_take()
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today DATE := app_private.italy_today();
  taken TEXT[];
BEGIN
  PERFORM app_private.require_admin();
  -- A check-in that was cancelled again: if it comes back, it is a new alert.
  DELETE FROM app_private.phone_alerts a
  WHERE a.day < today - 7
     OR (a.day = today
         AND a.job_id NOT IN (SELECT n.job_id FROM app_private.phone_new_check_ins() n));
  INSERT INTO app_private.phone_alerts (day, job_id)
  SELECT today, n.job_id FROM app_private.phone_new_check_ins() n WHERE NOT n.is_cleaned
  ON CONFLICT (day, job_id) DO NOTHING;

  WITH claimed AS (
    UPDATE app_private.phone_alerts a SET claimed_at = NOW()
    WHERE a.day = today AND a.sent_at IS NULL AND a.seen_at IS NULL
      AND (a.claimed_at IS NULL OR a.claimed_at < NOW() - INTERVAL '2 minutes')
      AND EXISTS (SELECT 1 FROM app_private.phone_subscriptions)
      AND a.job_id IN (SELECT n.job_id FROM app_private.phone_new_check_ins() n
                       WHERE NOT n.is_cleaned)
    RETURNING a.job_id)
  SELECT COALESCE(array_agg(c.job_id), ARRAY[]::TEXT[]) INTO taken FROM claimed c;

  RETURN jsonb_build_object(
    'alerts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'jobId', n.job_id, 'place', n.place, 'time', n.check_in_time)
        ORDER BY n.check_in_time NULLS LAST, n.place)
      FROM app_private.phone_new_check_ins() n WHERE n.job_id = ANY (taken)), '[]'::jsonb),
    'phones', CASE WHEN cardinality(taken) = 0 THEN '[]'::jsonb ELSE (
      SELECT jsonb_agg(jsonb_build_object(
        'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
      FROM app_private.phone_subscriptions s) END,
    'unseen', (SELECT count(*) FROM app_private.phone_alerts a
               WHERE a.day = today AND a.seen_at IS NULL));
END;
$$;

-- p_sent arrived at a phone. p_failed can be sent again at the next sync. p_gone: phones
-- that Apple or Google does not know any more.
CREATE OR REPLACE FUNCTION public.phone_alerts_done(p_sent TEXT[], p_failed TEXT[], p_gone TEXT[])
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_admin();
  UPDATE app_private.phone_alerts a SET sent_at = NOW()
  WHERE a.day = app_private.italy_today() AND a.job_id = ANY (p_sent);
  UPDATE app_private.phone_alerts a SET claimed_at = NULL
  WHERE a.day = app_private.italy_today() AND a.job_id = ANY (p_failed) AND a.sent_at IS NULL;
  DELETE FROM app_private.phone_subscriptions s WHERE s.endpoint = ANY (p_gone);
END;
$$;

REVOKE ALL ON FUNCTION app_private.italy_today(), app_private.phone_new_check_ins()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.phone_day(), public.phone_alert_seen(TEXT),
  public.phone_subscribe(TEXT, TEXT, TEXT), public.phone_unsubscribe(TEXT),
  public.phone_synced(INT), public.phone_last_sync(), public.phone_alerts_take(),
  public.phone_alerts_done(TEXT[], TEXT[], TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.phone_day(), public.phone_alert_seen(TEXT),
  public.phone_subscribe(TEXT, TEXT, TEXT), public.phone_unsubscribe(TEXT),
  public.phone_synced(INT), public.phone_last_sync(), public.phone_alerts_take(),
  public.phone_alerts_done(TEXT[], TEXT[], TEXT[]) TO authenticated;

COMMIT;
