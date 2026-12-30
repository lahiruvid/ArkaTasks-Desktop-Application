-- =============================================================================
-- ArkaTasks: the owner's website for his phone, and its alert "New check-in today".
-- Run it once in Supabase -> SQL Editor (phone/setup.mjs puts it together with the timer).
-- Safe to re-run. The desktop app does not know it and works as before.
-- New databases get the same from schema.sql.
--
-- Adds five tables in app_private and the functions below. The API cannot reach the tables: row
-- security (RLS) is on, and they have no policy. No existing table, policy or data is changed, and
-- app_state is only read.
--
-- To undo it (after the timer, see phone_timer.sql):
--   DROP FUNCTION IF EXISTS public.phone_day(), public.phone_alert_seen(BIGINT),
--     public.phone_subscribe(TEXT, TEXT, TEXT), public.phone_unsubscribe(TEXT),
--     public.phone_login_save(TEXT, TEXT, TEXT, TEXT, JSONB), public.phone_login_remove(BIGINT),
--     public.phone_check_begin(TEXT),
--     public.phone_check_save(TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT, JSONB),
--     public.phone_news_take(TEXT), public.phone_news_done(TEXT, BIGINT[], BIGINT[], TEXT[]);
--   DROP FUNCTION IF EXISTS app_private.phone_plan(), app_private.phone_login_states(),
--     app_private.phone_page_save(BIGINT, JSONB), app_private.phone_has_check_in(JSONB),
--     app_private.phone_is_stopped(app_private.phone_logins),
--     app_private.phone_is_news(app_private.phone_logins), app_private.phone_is_check_time(),
--     app_private.require_phone_worker(TEXT), app_private.italy_today(),
--     app_private.italy_now(), app_private.phone_now();
--   DROP TABLE IF EXISTS app_private.phone_alerts, app_private.phone_pages,
--     app_private.phone_logins, app_private.phone_subscriptions, app_private.phone_worker;
-- =============================================================================

-- An unreleased draft of this file (30 December 2026) had tables with the same names. Where it
-- was tried, it goes first. It never held anything that the owner typed.
DO $$
BEGIN
  IF to_regclass('app_private.phone_sync') IS NOT NULL THEN
    DROP FUNCTION IF EXISTS public.phone_alert_seen(TEXT), public.phone_synced(INT),
      public.phone_last_sync(), public.phone_alerts_take(),
      public.phone_alerts_done(TEXT[], TEXT[], TEXT[]), app_private.phone_new_check_ins();
    DROP TABLE app_private.phone_sync, app_private.phone_alerts, app_private.phone_subscriptions;
  END IF;
END $$;

BEGIN;

-- The phones that want alerts. A row is the address that Apple or Google gave to one phone.
CREATE TABLE IF NOT EXISTS app_private.phone_subscriptions (
  endpoint TEXT PRIMARY KEY CHECK (endpoint LIKE 'https://%' AND length(endpoint) <= 1000),
  p256dh TEXT NOT NULL CHECK (length(p256dh) BETWEEN 80 AND 100),
  auth TEXT NOT NULL CHECK (length(auth) BETWEEN 16 AND 40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The Krossbooking logins that the owner typed on the website.
CREATE TABLE IF NOT EXISTS app_private.phone_logins (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hotel_id TEXT NOT NULL CHECK (hotel_id ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  username TEXT NOT NULL CHECK (length(username) BETWEEN 1 AND 200),
  -- Both are encrypted (AES-256-GCM). The key is a secret of the functions, it is not here.
  password TEXT NOT NULL CHECK (password LIKE 'v1.%' AND length(password) <= 2000),
  session TEXT CHECK (session LIKE 'v1.%' AND length(session) <= 40000),
  -- Why the last check failed. NULL: it worked.
  problem TEXT CHECK (problem IN ('login', 'refused', 'blocked', 'no-answer', 'changed')),
  -- For the developer. No names, no texts of a page.
  detail TEXT CHECK (length(detail) <= 300),
  -- How often in a row it failed with this problem
  failures INT NOT NULL DEFAULT 0,
  -- Since when it fails, with whatever problem
  failing_since TIMESTAMPTZ,
  -- The owner got a message about it.
  told_at TIMESTAMPTZ,
  checked_at TIMESTAMPTZ NOT NULL,
  UNIQUE (hotel_id, username)
);

-- What Krossbooking's cleaning page said last about a day: the rooms that guests leave.
CREATE TABLE IF NOT EXISTS app_private.phone_pages (
  day DATE NOT NULL,
  login_id BIGINT NOT NULL REFERENCES app_private.phone_logins (id) ON DELETE CASCADE,
  -- [{"id", "name", "checkOut", "checkIn": {"time", "guests"}, "next": {"date", "guests"}}]
  rooms JSONB NOT NULL CHECK (jsonb_typeof(rooms) = 'array'),
  read_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (day, login_id)
);

-- One row for each check-in that was added on the day itself.
CREATE TABLE IF NOT EXISTS app_private.phone_alerts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  day DATE NOT NULL,
  hotel_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  sent_at TIMESTAMPTZ,
  -- The owner pressed OK.
  seen_at TIMESTAMPTZ,
  UNIQUE (day, hotel_id, room_id)
);

-- The function that the timer wakes.
CREATE TABLE IF NOT EXISTS app_private.phone_worker (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  -- Hex SHA-256 of its secret PHONE_CHECK_TOKEN. Never the token itself.
  token_sha256 TEXT CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  started_at TIMESTAMPTZ
);
INSERT INTO app_private.phone_worker (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

REVOKE ALL ON app_private.phone_subscriptions, app_private.phone_logins, app_private.phone_pages,
  app_private.phone_alerts, app_private.phone_worker FROM PUBLIC, anon, authenticated;
-- Row security without a policy: closed for the API, also when somebody grants a right by mistake.
ALTER TABLE app_private.phone_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.phone_logins ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.phone_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.phone_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.phone_worker ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------ the clock
-- The only clock of everything below. The tests replace it.
CREATE OR REPLACE FUNCTION app_private.phone_now()
RETURNS TIMESTAMPTZ
LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT NOW() $$;

-- The company works in Italy, whatever clock a server or a phone has.
CREATE OR REPLACE FUNCTION app_private.italy_now()
RETURNS TIMESTAMP
LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT app_private.phone_now() AT TIME ZONE 'Europe/Rome' $$;

CREATE OR REPLACE FUNCTION app_private.italy_today()
RETURNS DATE
LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT app_private.italy_now()::date $$;

-- From 8:00 to 19:00. The timer can come a little late.
CREATE OR REPLACE FUNCTION app_private.phone_is_check_time()
RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT app_private.italy_now()::time BETWEEN '08:00' AND '19:10' $$;

-- ------------------------------------------------------------ the logins
CREATE OR REPLACE FUNCTION app_private.require_phone_worker(p_token TEXT)
RETURNS VOID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_token IS NULL OR length(p_token) < 32 OR NOT EXISTS (
    SELECT 1 FROM app_private.phone_worker w
    WHERE w.token_sha256 = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')) THEN
    RAISE EXCEPTION 'The token is not valid' USING ERRCODE = '42501';
  END IF;
END;
$$;

-- No more tries. A login that Krossbooking does not accept: until the owner types it again,
-- because more tries could lock the account. Its firewall refuses the server: until tomorrow.
CREATE OR REPLACE FUNCTION app_private.phone_is_stopped(l app_private.phone_logins)
RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT l.failures >= 2 AND (l.problem IN ('login', 'refused') OR (l.problem = 'blocked'
    AND (l.checked_at AT TIME ZONE 'Europe/Rome')::date = app_private.italy_today()))
$$;

-- The owner has to know: it stopped, or it has failed for four checks. Once a day, as long as
-- he gets no alerts from this hotel.
CREATE OR REPLACE FUNCTION app_private.phone_is_news(l app_private.phone_logins)
RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT l.problem IS NOT NULL
    AND (l.told_at IS NULL
      OR (l.told_at AT TIME ZONE 'Europe/Rome')::date < app_private.italy_today())
    AND (app_private.phone_is_stopped(l)
      OR l.failing_since <= app_private.phone_now() - INTERVAL '44 minutes')
$$;

-- What the website shows about the logins. Never a password, not even an encrypted one.
CREATE OR REPLACE FUNCTION app_private.phone_login_states()
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', l.id, 'hotelId', l.hotel_id, 'username', l.username,
    'hotel', COALESCE(NULLIF(btrim(s.payload -> 'krossbooking_hotels' -> l.hotel_id ->> 'name'), ''),
      l.hotel_id),
    'problem', l.problem, 'detail', l.detail, 'since', l.failing_since,
    'isStopped', app_private.phone_is_stopped(l),
    'readAt', (SELECT p.read_at FROM app_private.phone_pages p
      WHERE p.login_id = l.id AND p.day = app_private.italy_today())
  ) ORDER BY l.hotel_id, l.username), '[]'::jsonb)
  FROM app_private.phone_logins l
  LEFT JOIN public.app_state s ON s.id = 'main'
$$;

-- ------------------------------------------------------------ the pages and what is new in them
CREATE OR REPLACE FUNCTION app_private.phone_has_check_in(p_room JSONB)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$ SELECT COALESCE(jsonb_typeof(p_room -> 'checkIn') = 'object', FALSE) $$;

-- Keeps the newest page of a day. A room that guests leave today, and that has a check-in today
-- which was not there in the page before, becomes an alert. The first page of a day has no page
-- before it, so it makes no alerts. From the evening on the page of tomorrow is read as well:
-- that is the page before the first one of the next morning.
CREATE OR REPLACE FUNCTION app_private.phone_page_save(p_login BIGINT, p_page JSONB)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today DATE := app_private.italy_today();
  page_day DATE := (p_page ->> 'day')::date;
  hotel TEXT;
  before JSONB;
BEGIN
  IF page_day IS NULL OR page_day NOT BETWEEN today AND today + 1 THEN
    RETURN;
  END IF;
  SELECT l.hotel_id INTO STRICT hotel FROM app_private.phone_logins l WHERE l.id = p_login;
  SELECT p.rooms INTO before FROM app_private.phone_pages p
  WHERE p.day = page_day AND p.login_id = p_login;
  IF page_day = today AND before IS NOT NULL THEN
    INSERT INTO app_private.phone_alerts (day, hotel_id, room_id)
    SELECT DISTINCT today, hotel, r ->> 'id'
    FROM jsonb_array_elements(p_page -> 'rooms') r
    WHERE app_private.phone_has_check_in(r) AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(before) b
      WHERE b ->> 'id' = r ->> 'id' AND app_private.phone_has_check_in(b))
    ON CONFLICT (day, hotel_id, room_id) DO NOTHING;
  END IF;

  INSERT INTO app_private.phone_pages (day, login_id, rooms, read_at)
  VALUES (page_day, p_login, p_page -> 'rooms', app_private.phone_now())
  ON CONFLICT (day, login_id) DO UPDATE SET rooms = EXCLUDED.rooms, read_at = EXCLUDED.read_at;

  -- A check-in that was cancelled again. If it comes back, it is a new alert.
  DELETE FROM app_private.phone_alerts a
  WHERE a.day = today AND a.hotel_id = hotel AND NOT EXISTS (
    SELECT 1 FROM app_private.phone_pages p
    JOIN app_private.phone_logins l ON l.id = p.login_id
    CROSS JOIN LATERAL jsonb_array_elements(p.rooms) r
    WHERE p.day = today AND l.hotel_id = a.hotel_id AND r ->> 'id' = a.room_id
      AND app_private.phone_has_check_in(r));
  DELETE FROM app_private.phone_pages p WHERE p.day < today;
  DELETE FROM app_private.phone_alerts a WHERE a.day < today - 7;
END;
$$;

-- Today's places: the rooms of Krossbooking's pages, with what the owner keeps about them on the
-- computer (name, beds, cleaners), and the other places that he planned there for today.
CREATE OR REPLACE FUNCTION app_private.phone_plan()
RETURNS TABLE (
  place_key TEXT, place_name TEXT, single_beds JSONB, double_beds JSONB, is_cleaned BOOLEAN,
  is_krossbooking BOOLEAN, check_out TEXT, check_in_date TEXT, check_in_time TEXT, guests JSONB,
  cleaners JSONB, alert_id BIGINT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH RECURSIVE
  -- Read once: the whole plan of the company is one large document.
  data AS MATERIALIZED (
    SELECT s.payload, app_private.italy_today() AS today FROM public.app_state s WHERE s.id = 'main'
  ),
  places AS (
    SELECT p ->> 'id' AS id, NULLIF(p ->> 'merged_into', '') AS merged_into,
      NULLIF(btrim(p ->> 'name'), '') AS name, p -> 'single_beds' AS singles,
      p -> 'double_beds' AS doubles, COALESCE(p ->> 'archived', '') = 'true' AS is_archived,
      p ->> 'external_hotel' AS hotel_id, p ->> 'external_room_id' AS room_id
    FROM data, jsonb_array_elements(COALESCE(payload -> 'properties', '[]'::jsonb)) p
  ),
  -- A copy that the owner merged stands for the place he kept.
  linked AS (
    SELECT p.hotel_id, p.room_id, p.id, p.merged_into, 1 AS step FROM places p
    WHERE p.hotel_id IS NOT NULL AND p.room_id IS NOT NULL
    UNION ALL
    SELECT k.hotel_id, k.room_id, p.id, p.merged_into, k.step + 1
    FROM linked k JOIN places p ON p.id = k.merged_into WHERE k.step < 10
  ),
  place_of_room AS (
    SELECT DISTINCT ON (k.hotel_id, k.room_id) k.hotel_id, k.room_id, p.id, p.name, p.singles,
      p.doubles, p.is_archived
    FROM linked k JOIN places p ON p.id = k.id
    WHERE k.merged_into IS NULL
    ORDER BY k.hotel_id, k.room_id, p.is_archived, p.id
  ),
  jobs AS (
    -- One cleaning for each place: the one with a cleaner before the one without.
    SELECT DISTINCT ON (j ->> 'property_id') j ->> 'property_id' AS place_id, j,
      jsonb_array_length(COALESCE(j -> 'job_assignments', '[]'::jsonb)) > 0 AS has_cleaner,
      COALESCE(j -> 'krossbooking' -> 'listed_on' ? today::text, FALSE) AS is_listed
    FROM data, jsonb_array_elements(COALESCE(payload -> 'jobs', '[]'::jsonb)) j
    WHERE j ->> 'date' = today::text AND COALESCE(j ->> 'status', '') <> 'cancelled'
    ORDER BY j ->> 'property_id', has_cleaner DESC, is_listed DESC
  ),
  pages AS (
    SELECT l.hotel_id, p.rooms, p.read_at
    FROM data JOIN app_private.phone_pages p ON p.day = data.today
    JOIN app_private.phone_logins l ON l.id = p.login_id
  ),
  rooms AS (
    -- Two logins can see the same room.
    SELECT DISTINCT ON (p.hotel_id, r ->> 'id') p.hotel_id, r ->> 'id' AS room_id, r
    FROM pages p CROSS JOIN LATERAL jsonb_array_elements(p.rooms) r
    ORDER BY p.hotel_id, r ->> 'id', p.read_at DESC
  ),
  own_rooms AS (
    -- Two hotels can have the same place, when the owner merged them.
    SELECT DISTINCT ON (COALESCE(p.id, o.hotel_id || '/' || o.room_id))
      o.hotel_id, o.room_id, o.r, p.id AS place_id, p.name, p.singles, p.doubles, j.j AS job,
      COALESCE(o.r -> 'next' ->> 'date', j.j -> 'krossbooking' ->> 'check_in_date') AS next_date
    FROM rooms o
    LEFT JOIN place_of_room p ON p.hotel_id = o.hotel_id AND p.room_id = o.room_id
    LEFT JOIN jobs j ON j.place_id = p.id
    -- An archived place is one that he does not clean any more.
    WHERE p.is_archived IS NOT TRUE
    ORDER BY COALESCE(p.id, o.hotel_id || '/' || o.room_id),
      app_private.phone_has_check_in(o.r) DESC, o.hotel_id, o.room_id
  ),
  all_places AS (
    SELECT o.hotel_id || '/' || o.room_id AS place_key,
      COALESCE(o.name, o.r ->> 'name') AS place_name,
      COALESCE(o.job -> 'single_beds', o.singles) AS single_beds,
      COALESCE(o.job -> 'double_beds', o.doubles) AS double_beds,
      o.job, TRUE AS is_krossbooking, o.r ->> 'checkOut' AS check_out,
      CASE WHEN app_private.phone_has_check_in(o.r) THEN today::text
        WHEN o.next_date > today::text THEN o.next_date END AS check_in_date,
      CASE WHEN app_private.phone_has_check_in(o.r) THEN o.r -> 'checkIn' ->> 'time'
        -- Only the list on the computer has the time of a later day.
        WHEN o.next_date > today::text AND o.job -> 'krossbooking' ->> 'check_in_date' = o.next_date
          THEN o.job -> 'krossbooking' ->> 'check_in_time' END AS check_in_time,
      CASE WHEN app_private.phone_has_check_in(o.r) THEN o.r -> 'checkIn' -> 'guests'
        WHEN o.next_date > today::text
          THEN COALESCE(o.r -> 'next' -> 'guests', o.job -> 'krossbooking' -> 'guests')
      END AS guests,
      a.id AS alert_id
    FROM data CROSS JOIN own_rooms o
    LEFT JOIN app_private.phone_alerts a ON a.day = data.today AND a.hotel_id = o.hotel_id
      AND a.room_id = o.room_id AND a.seen_at IS NULL
    UNION ALL
    SELECT j.place_id, btrim(j.j ->> 'place_name'), j.j -> 'single_beds', j.j -> 'double_beds', j.j,
      shown.is_listed,
      CASE WHEN shown.is_listed THEN j.j -> 'krossbooking' ->> 'check_out' END,
      CASE WHEN shown.is_listed THEN j.j -> 'krossbooking' ->> 'check_in_date' END,
      CASE WHEN shown.is_listed THEN j.j -> 'krossbooking' ->> 'check_in_time' END,
      CASE WHEN shown.is_listed THEN j.j -> 'krossbooking' -> 'guests' END, NULL::BIGINT
    FROM jobs j
    -- The computer's list counts only for a hotel whose page of today is not here.
    CROSS JOIN LATERAL (SELECT j.is_listed AND NOT EXISTS (
      SELECT 1 FROM pages g WHERE g.hotel_id = COALESCE(
        j.j -> 'krossbooking' ->> 'hotel_id',
        (SELECT p.hotel_id FROM places p WHERE p.id = j.place_id))) AS is_listed) shown
    WHERE (shown.is_listed OR j.has_cleaner)
      AND NOT EXISTS (SELECT 1 FROM own_rooms o WHERE o.place_id = j.place_id)
  )
  SELECT a.place_key, a.place_name, a.single_beds, a.double_beds,
    COALESCE(a.job ->> 'status', '') = 'completed', a.is_krossbooking, a.check_out,
    a.check_in_date, a.check_in_time, NULLIF(a.guests, 'null'::jsonb),
    (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'name', COALESCE(NULLIF(btrim(e ->> 'name'), ''), x ->> 'employee_name'),
        'color', e ->> 'color_code') ORDER BY position), '[]'::jsonb)
      FROM jsonb_array_elements(COALESCE(a.job -> 'job_assignments', '[]'::jsonb))
        WITH ORDINALITY AS assignments(x, position)
      LEFT JOIN LATERAL (
        SELECT employee FROM data,
          jsonb_array_elements(COALESCE(payload -> 'employees', '[]'::jsonb)) employee
        WHERE employee ->> 'id' = x ->> 'employee_id' LIMIT 1) found(e) ON TRUE),
    -- A place that is cleaned already needs no alert.
    CASE WHEN COALESCE(a.job ->> 'status', '') <> 'completed' THEN a.alert_id END
  FROM all_places a
$$;

-- ------------------------------------------------------------ for the website (admins only)
CREATE OR REPLACE FUNCTION public.phone_day()
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_admin();
  RETURN jsonb_build_object(
    'day', app_private.italy_today(),
    'logins', app_private.phone_login_states(),
    'places', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'key', p.place_key, 'name', p.place_name, 'singleBeds', COALESCE(p.single_beds, '0'::jsonb),
        'doubleBeds', COALESCE(p.double_beds, '0'::jsonb), 'isCleaned', p.is_cleaned,
        'isKrossbooking', p.is_krossbooking, 'checkOut', p.check_out,
        'checkInDate', p.check_in_date, 'checkInTime', p.check_in_time, 'guests', p.guests,
        'cleaners', p.cleaners, 'alertId', p.alert_id))
      FROM app_private.phone_plan() p), '[]'::jsonb));
END;
$$;

-- The owner pressed OK on the red card.
CREATE OR REPLACE FUNCTION public.phone_alert_seen(p_alert BIGINT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_admin();
  UPDATE app_private.phone_alerts a SET seen_at = app_private.phone_now() WHERE a.id = p_alert;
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

-- A login that the function `phone` has just tried, with the page that it saw. The same hotel and
-- username again: the password is new, and it gets a new start.
CREATE OR REPLACE FUNCTION public.phone_login_save(
  p_hotel TEXT, p_username TEXT, p_password TEXT, p_session TEXT, p_pages JSONB)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  login BIGINT;
BEGIN
  PERFORM app_private.require_admin();
  INSERT INTO app_private.phone_logins (hotel_id, username, password, session, checked_at)
  VALUES (p_hotel, p_username, p_password, p_session, app_private.phone_now())
  ON CONFLICT (hotel_id, username) DO UPDATE SET password = EXCLUDED.password,
    session = EXCLUDED.session, checked_at = EXCLUDED.checked_at, problem = NULL, detail = NULL,
    failures = 0, failing_since = NULL, told_at = NULL
  RETURNING id INTO login;
  PERFORM app_private.phone_page_save(login, page) FROM jsonb_array_elements(p_pages) page;
END;
$$;

CREATE OR REPLACE FUNCTION public.phone_login_remove(p_login BIGINT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_admin();
  DELETE FROM app_private.phone_logins l WHERE l.id = p_login;
END;
$$;

-- ------------------------------------------------------------ for the check (its token only)
-- What to check now. NULL: nothing is due. Whoever wakes the function, and how often: there is
-- one check at a time, and none outside of the working day.
CREATE OR REPLACE FUNCTION public.phone_check_begin(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today DATE := app_private.italy_today();
BEGIN
  PERFORM app_private.require_phone_worker(p_token);
  IF NOT app_private.phone_is_check_time() THEN
    RETURN NULL;
  END IF;
  UPDATE app_private.phone_worker w SET started_at = app_private.phone_now()
  WHERE w.started_at IS NULL OR w.started_at < app_private.phone_now() - INTERVAL '10 minutes';
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'days', CASE WHEN app_private.italy_now()::time >= '17:00'
      THEN jsonb_build_array(today, today + 1) ELSE jsonb_build_array(today) END,
    'logins', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', l.id, 'hotelId', l.hotel_id,
        'username', l.username, 'password', l.password, 'session', l.session) ORDER BY l.id)
      FROM app_private.phone_logins l WHERE NOT app_private.phone_is_stopped(l)), '[]'::jsonb));
END;
$$;

-- The result for one login. p_password: the encrypted password that was used. When the owner
-- has saved a new one in the meantime, this result is about the old one and does not count.
CREATE OR REPLACE FUNCTION public.phone_check_save(
  p_token TEXT, p_login BIGINT, p_password TEXT, p_session TEXT, p_problem TEXT, p_detail TEXT,
  p_pages JSONB)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_phone_worker(p_token);
  UPDATE app_private.phone_logins l SET
    session = p_session,
    problem = p_problem,
    detail = left(p_detail, 300),
    failures = CASE WHEN p_problem IS NULL THEN 0
      WHEN p_problem = l.problem THEN l.failures + 1 ELSE 1 END,
    failing_since = CASE WHEN p_problem IS NOT NULL
      THEN COALESCE(l.failing_since, app_private.phone_now()) END,
    -- A new problem that he has to know about is told again.
    told_at = CASE WHEN p_problem = l.problem OR p_problem IN ('no-answer', 'changed')
      THEN l.told_at END,
    checked_at = app_private.phone_now()
  WHERE l.id = p_login AND l.password = p_password;
  IF FOUND THEN
    PERFORM app_private.phone_page_save(p_login, page) FROM jsonb_array_elements(p_pages) page;
  END IF;
END;
$$;

-- The messages that nobody got yet, and the phones to send them to.
CREATE OR REPLACE FUNCTION public.phone_news_take(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_phone_worker(p_token);
  -- Mostly there is nothing. Then the large document stays closed.
  IF NOT EXISTS (SELECT 1 FROM app_private.phone_alerts a WHERE a.day = app_private.italy_today()
      AND a.sent_at IS NULL AND a.seen_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM app_private.phone_logins l WHERE app_private.phone_is_news(l)) THEN
    RETURN '{"alerts": [], "logins": [], "phones": [], "unseen": 0}'::jsonb;
  END IF;
  RETURN (
    WITH unseen AS MATERIALIZED (
      SELECT p.* FROM app_private.phone_plan() p WHERE p.alert_id IS NOT NULL)
    SELECT jsonb_build_object(
      'alerts', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', u.alert_id, 'place', u.place_name, 'time', u.check_in_time)
          ORDER BY u.check_in_time NULLS LAST, u.place_name)
        FROM unseen u JOIN app_private.phone_alerts a ON a.id = u.alert_id
        WHERE a.sent_at IS NULL), '[]'::jsonb),
      'logins', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', l.id, 'problem', l.problem, 'hotel', state ->> 'hotel',
          'since', to_char(l.failing_since AT TIME ZONE 'Europe/Rome', 'HH24:MI')) ORDER BY l.id)
        FROM app_private.phone_logins l
        JOIN jsonb_array_elements(app_private.phone_login_states()) state
          ON (state ->> 'id')::bigint = l.id
        WHERE app_private.phone_is_news(l)), '[]'::jsonb),
      'phones', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
        FROM app_private.phone_subscriptions s), '[]'::jsonb),
      'unseen', (SELECT count(*) FROM unseen)));
END;
$$;

-- What arrived at a phone. The rest is sent again after the next check. p_gone: phones that
-- Apple or Google does not know any more.
CREATE OR REPLACE FUNCTION public.phone_news_done(
  p_token TEXT, p_alerts BIGINT[], p_logins BIGINT[], p_gone TEXT[])
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_phone_worker(p_token);
  UPDATE app_private.phone_alerts a SET sent_at = app_private.phone_now() WHERE a.id = ANY (p_alerts);
  UPDATE app_private.phone_logins l SET told_at = app_private.phone_now()
  WHERE l.id = ANY (p_logins) AND l.problem IS NOT NULL;
  DELETE FROM app_private.phone_subscriptions s WHERE s.endpoint = ANY (p_gone);
END;
$$;

-- ------------------------------------------------------------ who may call what
REVOKE ALL ON FUNCTION app_private.phone_now(), app_private.italy_now(), app_private.italy_today(),
  app_private.phone_is_check_time(), app_private.require_phone_worker(TEXT),
  app_private.phone_is_stopped(app_private.phone_logins),
  app_private.phone_is_news(app_private.phone_logins), app_private.phone_login_states(),
  app_private.phone_has_check_in(JSONB), app_private.phone_page_save(BIGINT, JSONB),
  app_private.phone_plan() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.phone_day(), public.phone_alert_seen(BIGINT),
  public.phone_subscribe(TEXT, TEXT, TEXT), public.phone_unsubscribe(TEXT),
  public.phone_login_save(TEXT, TEXT, TEXT, TEXT, JSONB), public.phone_login_remove(BIGINT),
  public.phone_check_begin(TEXT),
  public.phone_check_save(TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT, JSONB),
  public.phone_news_take(TEXT), public.phone_news_done(TEXT, BIGINT[], BIGINT[], TEXT[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phone_day(), public.phone_alert_seen(BIGINT),
  public.phone_subscribe(TEXT, TEXT, TEXT), public.phone_unsubscribe(TEXT),
  public.phone_login_save(TEXT, TEXT, TEXT, TEXT, JSONB), public.phone_login_remove(BIGINT)
  TO authenticated;
-- The check runs without a user. The token inside each function is its key.
GRANT EXECUTE ON FUNCTION public.phone_check_begin(TEXT),
  public.phone_check_save(TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT, JSONB),
  public.phone_news_take(TEXT), public.phone_news_done(TEXT, BIGINT[], BIGINT[], TEXT[]) TO anon;

-- Lets the API see the new functions at once.
NOTIFY pgrst, 'reload schema';

COMMIT;
