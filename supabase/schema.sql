-- =============================================================================
-- ArkaTasks: Supabase schema. Same file on every branch.
-- Run it in Supabase -> SQL Editor, or with the "Supabase setup" GitHub workflow.
-- Safe to re-run.
--
-- Sign-in is Google only (Supabase Auth, Google provider). It stores no passwords.
-- Access order: Google proves the email, then public.access_allowlist decides.
--   admin    -> full access to the owner app (the seeded admin Gmails, see below)
--   employee -> only their own cleaning tiles, through the Spring Boot backend
-- Anyone not on the allowlist gets nothing: every table below needs an admin or
-- a security-definer function that checks the allowlist first.
--
-- Tables:
--   app_state          live shared JSON (one row, id = 'main')        admins only
--   app_state_history  the newest 50 uploads                          admins only
--   app_full_backups   daily disaster-recovery copies                 admins only
--   access_allowlist   who may sign in, and as what                   admins only
--   clean_outbox       one row per "I cleaned this place" tap         admins read
--   app_heartbeat      last sign of life of each desktop app          admins read
-- app_private.deleted_items remembers what was deleted permanently (not in the API).
-- app_private.phone_* hold the owner's phones, his Krossbooking logins (the passwords are
-- encrypted, the key is not in the database), what those pages said, and the alerts. Not in the
-- API.
-- app_heartbeat is written only through app_heartbeat_ping, which the desktop app calls
-- with the signed-in admin's own JWT.
-- The backend never holds the service_role key. It calls the functions at the
-- bottom with the employee's own JWT, or (outbox relay only) with a relay token
-- whose SHA-256 is stored in app_private.settings.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Private settings (not exposed through the API)
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS app_private;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS app_private.settings (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  -- Optional. When set (for example 'example.com'), employees must use that domain.
  -- The admins below are exempt. The allowlist is always checked either way.
  allowed_email_domain TEXT,
  -- Hex SHA-256 of OUTBOX_RELAY_TOKEN (the GitHub secret). Never the token itself.
  outbox_relay_token_sha256 TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO app_private.settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- The seeded admin Gmails (lower case). Written by the "Supabase setup" workflow from
-- the ADMIN_EMAILS GitHub secret, so no real address lives in this file. Re-running
-- this file keeps the stored list.
ALTER TABLE app_private.settings ADD COLUMN IF NOT EXISTS seed_admin_emails TEXT[];

-- ---------------------------------------------------------------------------
-- Allowlist
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.access_allowlist (
  email TEXT PRIMARY KEY CHECK (email = lower(btrim(email)) AND email LIKE '%_@_%'),
  role TEXT NOT NULL CHECK (role IN ('admin', 'employee')),
  -- app_state.payload.employees[].id for employees. NULL for admins.
  employee_id TEXT UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  -- Display and WhatsApp only. Never used to sign in.
  phone TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (role = 'admin' OR employee_id IS NOT NULL)
);

-- The admins are not listed here. The "Supabase setup" workflow inserts them from the
-- ADMIN_EMAILS GitHub secret after this file runs (and records them in
-- app_private.settings.seed_admin_emails). Running this file by hand keeps existing rows.

-- Email from a Google sign-in only. NULL for anonymous, email/password or phone users,
-- so a self-registered email address can never match an allowlist row.
CREATE OR REPLACE FUNCTION public.current_google_email()
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE
    WHEN COALESCE(auth.jwt() -> 'app_metadata' -> 'providers', '[]'::jsonb) ? 'google'
      OR auth.jwt() -> 'app_metadata' ->> 'provider' = 'google'
    THEN lower(btrim(auth.jwt() ->> 'email'))
  END
$$;

-- The caller's allowlist row, or no row. Every check below goes through this.
CREATE OR REPLACE FUNCTION public.my_access()
RETURNS TABLE (email TEXT, role TEXT, employee_id TEXT, display_name TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT a.email, a.role, a.employee_id, a.display_name
  FROM public.access_allowlist a
  CROSS JOIN app_private.settings s
  WHERE a.email = public.current_google_email()
    AND (
      a.role = 'admin'
      OR NULLIF(btrim(s.allowed_email_domain), '') IS NULL
      OR a.email LIKE '%@' || lower(btrim(s.allowed_email_domain))
    )
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.my_access() m WHERE m.role = 'admin')
$$;

ALTER TABLE public.access_allowlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.access_allowlist FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.access_allowlist TO authenticated;

DROP POLICY IF EXISTS "admin_all_access_allowlist" ON public.access_allowlist;
CREATE POLICY "admin_all_access_allowlist" ON public.access_allowlist
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- The seeded admins cannot be demoted or removed from the app. The list lives in
-- app_private.settings (not reachable through the API), so the function runs as its
-- owner to read it.
CREATE OR REPLACE FUNCTION app_private.protect_seed_admins()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF OLD.email = ANY (COALESCE(
       (SELECT s.seed_admin_emails FROM app_private.settings s WHERE s.id = 1),
       ARRAY[]::TEXT[]))
     AND (TG_OP = 'DELETE' OR NEW.role <> 'admin' OR NEW.email <> OLD.email) THEN
    RAISE EXCEPTION 'The seeded admin % cannot be changed or removed', OLD.email;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS access_allowlist_protect_admins ON public.access_allowlist;
CREATE TRIGGER access_allowlist_protect_admins
  BEFORE UPDATE OR DELETE ON public.access_allowlist
  FOR EACH ROW EXECUTE FUNCTION app_private.protect_seed_admins();

-- ---------------------------------------------------------------------------
-- Old password login: removed (no passwords are stored).
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS public.app_login;

-- ---------------------------------------------------------------------------
-- One JSON document for the whole app (admins only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_state (
  id TEXT PRIMARY KEY DEFAULT 'main',
  payload JSONB NOT NULL DEFAULT '{"properties":[],"employees":[],"jobs":[]}'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.app_state (id, payload)
VALUES ('main', '{"properties":[],"employees":[],"jobs":[]}'::jsonb)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.app_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_state FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.app_state TO authenticated;

DROP POLICY IF EXISTS "anon_all_app_state" ON public.app_state;
DROP POLICY IF EXISTS "anon_select_app_state" ON public.app_state;
DROP POLICY IF EXISTS "anon_insert_app_state" ON public.app_state;
DROP POLICY IF EXISTS "anon_update_app_state" ON public.app_state;
DROP POLICY IF EXISTS "admin_select_app_state" ON public.app_state;
DROP POLICY IF EXISTS "admin_insert_app_state" ON public.app_state;
DROP POLICY IF EXISTS "admin_update_app_state" ON public.app_state;

-- No DELETE for anyone: devices can read, insert and update but never wipe the row.
CREATE POLICY "admin_select_app_state" ON public.app_state
  FOR SELECT TO authenticated USING (public.is_admin());
CREATE POLICY "admin_insert_app_state" ON public.app_state
  FOR INSERT TO authenticated WITH CHECK (public.is_admin());
CREATE POLICY "admin_update_app_state" ON public.app_state
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Reject empty work payloads so no client can wipe the live DB row
CREATE OR REPLACE FUNCTION public.app_state_reject_empty()
RETURNS trigger AS $$
DECLARE
  p_count int;
  e_count int;
  j_count int;
  old_score int;
  new_score int;
BEGIN
  p_count := COALESCE(jsonb_array_length(NEW.payload->'properties'), 0);
  e_count := COALESCE(jsonb_array_length(NEW.payload->'employees'), 0);
  j_count := COALESCE(jsonb_array_length(NEW.payload->'jobs'), 0);
  new_score := p_count + e_count + j_count;

  IF TG_OP = 'UPDATE' THEN
    old_score :=
      COALESCE(jsonb_array_length(OLD.payload->'properties'), 0) +
      COALESCE(jsonb_array_length(OLD.payload->'employees'), 0) +
      COALESCE(jsonb_array_length(OLD.payload->'jobs'), 0);
    IF old_score > 0 AND new_score = 0 THEN
      RAISE EXCEPTION 'Refusing empty overwrite of app_state (data protection)';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS app_state_reject_empty_trg ON public.app_state;
CREATE TRIGGER app_state_reject_empty_trg
  BEFORE INSERT OR UPDATE ON public.app_state
  FOR EACH ROW EXECUTE PROCEDURE public.app_state_reject_empty();

-- ---------------------------------------------------------------------------
-- The newest cloud uploads, to go back to one of them (admins only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_state_history (
  id BIGSERIAL PRIMARY KEY,
  payload JSONB NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT 'upload',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS app_state_history_created_at_idx
  ON public.app_state_history (created_at DESC);

ALTER TABLE public.app_state_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_state_history FROM anon;
GRANT SELECT, INSERT, DELETE ON public.app_state_history TO authenticated;
GRANT USAGE ON SEQUENCE public.app_state_history_id_seq TO authenticated;

DROP POLICY IF EXISTS "anon_all_app_state_history" ON public.app_state_history;
DROP POLICY IF EXISTS "anon_select_app_state_history" ON public.app_state_history;
DROP POLICY IF EXISTS "anon_insert_app_state_history" ON public.app_state_history;
DROP POLICY IF EXISTS "anon_delete_app_state_history" ON public.app_state_history;
DROP POLICY IF EXISTS "admin_select_app_state_history" ON public.app_state_history;
DROP POLICY IF EXISTS "admin_insert_app_state_history" ON public.app_state_history;
DROP POLICY IF EXISTS "admin_delete_app_state_history" ON public.app_state_history;

CREATE POLICY "admin_select_app_state_history" ON public.app_state_history
  FOR SELECT TO authenticated USING (public.is_admin());
CREATE POLICY "admin_insert_app_state_history" ON public.app_state_history
  FOR INSERT TO authenticated WITH CHECK (public.is_admin());
CREATE POLICY "admin_delete_app_state_history" ON public.app_state_history
  FOR DELETE TO authenticated USING (public.is_admin());

-- Runs with the rights of the admin who uploads: he may delete copies anyway.
CREATE OR REPLACE FUNCTION app_private.keep_newest_copies()
RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.app_state_history h
  WHERE h.id <= (
    SELECT older.id FROM public.app_state_history older
    ORDER BY older.id DESC OFFSET 50 LIMIT 1);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION app_private.keep_newest_copies() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS app_state_history_keep_newest_trg ON public.app_state_history;
CREATE TRIGGER app_state_history_keep_newest_trg
  AFTER INSERT ON public.app_state_history
  FOR EACH STATEMENT EXECUTE FUNCTION app_private.keep_newest_copies();

-- The copies from before. DELETE alone would not give the space on the disk back.
DO $$
BEGIN
  IF (SELECT count(*) FROM public.app_state_history) > 50 THEN
    CREATE TEMP TABLE newest_copies AS
      SELECT * FROM public.app_state_history ORDER BY id DESC LIMIT 50;
    TRUNCATE public.app_state_history;
    INSERT INTO public.app_state_history SELECT * FROM newest_copies ORDER BY id;
    DROP TABLE newest_copies;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Full disaster-recovery snapshots (admins only). The app keeps ~60 newest rows.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_full_backups (
  id BIGSERIAL PRIMARY KEY,
  payload JSONB NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT 'daily',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS app_full_backups_created_at_idx
  ON public.app_full_backups (created_at DESC);

ALTER TABLE public.app_full_backups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_full_backups FROM anon;
GRANT SELECT, INSERT, DELETE ON public.app_full_backups TO authenticated;
GRANT USAGE ON SEQUENCE public.app_full_backups_id_seq TO authenticated;

DROP POLICY IF EXISTS "anon_select_app_full_backups" ON public.app_full_backups;
DROP POLICY IF EXISTS "anon_insert_app_full_backups" ON public.app_full_backups;
DROP POLICY IF EXISTS "anon_delete_app_full_backups" ON public.app_full_backups;
DROP POLICY IF EXISTS "admin_select_app_full_backups" ON public.app_full_backups;
DROP POLICY IF EXISTS "admin_insert_app_full_backups" ON public.app_full_backups;
DROP POLICY IF EXISTS "admin_delete_app_full_backups" ON public.app_full_backups;

CREATE POLICY "admin_select_app_full_backups" ON public.app_full_backups
  FOR SELECT TO authenticated USING (public.is_admin());
CREATE POLICY "admin_insert_app_full_backups" ON public.app_full_backups
  FOR INSERT TO authenticated WITH CHECK (public.is_admin());
CREATE POLICY "admin_delete_app_full_backups" ON public.app_full_backups
  FOR DELETE TO authenticated USING (public.is_admin());

-- ---------------------------------------------------------------------------
-- Clean taps: transactional outbox
-- A tap is checked with the employee's own JWT (clean_details), stored as PENDING
-- (outbox_store), and the backend's scheduled relay notifies the owner side and
-- sets RELAYED (outbox_pending / outbox_mark_relayed). Admins can read the table.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.clean_outbox (
  apartment_id TEXT NOT NULL,
  date DATE NOT NULL,
  employee_id TEXT NOT NULL,
  employee_name TEXT NOT NULL DEFAULT '',
  employee_phone TEXT,
  apartment_name TEXT NOT NULL DEFAULT '',
  clean_time TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RELAYED')),
  attempts INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  relayed_at TIMESTAMPTZ,
  PRIMARY KEY (apartment_id, date, employee_id)
);
ALTER TABLE public.clean_outbox ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS clean_outbox_pending_idx
  ON public.clean_outbox (created_at) WHERE status = 'PENDING';

ALTER TABLE public.clean_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.clean_outbox FROM anon;
REVOKE ALL ON public.clean_outbox FROM authenticated;
GRANT SELECT ON public.clean_outbox TO authenticated;

DROP POLICY IF EXISTS "anon_select_clean_outbox" ON public.clean_outbox;
DROP POLICY IF EXISTS "anon_insert_clean_outbox" ON public.clean_outbox;
DROP POLICY IF EXISTS "anon_update_clean_outbox" ON public.clean_outbox;
DROP POLICY IF EXISTS "admin_select_clean_outbox" ON public.clean_outbox;

CREATE POLICY "admin_select_clean_outbox" ON public.clean_outbox
  FOR SELECT TO authenticated USING (public.is_admin());

-- ---------------------------------------------------------------------------
-- Functions the Spring Boot backend calls through PostgREST (/rest/v1/rpc/...)
-- ---------------------------------------------------------------------------

-- Apartments one employee cleans on one day, from app_state.
CREATE OR REPLACE FUNCTION app_private.apartments_for(p_employee_id TEXT, p_day DATE)
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('apartmentId', t.apartment_id, 'name', t.name)
                            ORDER BY lower(t.name)), '[]'::jsonb)
  FROM (
    SELECT DISTINCT ON (j ->> 'property_id')
      j ->> 'property_id' AS apartment_id,
      btrim(j ->> 'place_name') AS name
    FROM public.app_state s
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.payload -> 'jobs', '[]'::jsonb)) j
    WHERE s.id = 'main'
      AND j ->> 'date' = p_day::text
      AND lower(COALESCE(j ->> 'status', '')) <> 'cancelled'
      AND COALESCE(j ->> 'property_id', '') <> ''
      AND COALESCE(btrim(j ->> 'place_name'), '') <> ''
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(COALESCE(j -> 'job_assignments', '[]'::jsonb)) a
        WHERE a ->> 'employee_id' = p_employee_id
      )
    ORDER BY j ->> 'property_id'
  ) t
$$;

-- The signed-in employee: id, name, phone. No row for admins, archived employees
-- or anyone not on the allowlist.
CREATE OR REPLACE FUNCTION app_private.me_as_employee()
RETURNS TABLE (employee_id TEXT, name TEXT, phone TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.employee_id,
         COALESCE(NULLIF(btrim(e ->> 'name'), ''), m.display_name),
         COALESCE(NULLIF(btrim(e ->> 'phone'), ''), a.phone)
  FROM public.my_access() m
  JOIN public.access_allowlist a ON a.email = m.email
  LEFT JOIN public.app_state s ON s.id = 'main'
  LEFT JOIN LATERAL (
    SELECT x FROM jsonb_array_elements(COALESCE(s.payload -> 'employees', '[]'::jsonb)) x
    WHERE x ->> 'id' = m.employee_id
    LIMIT 1
  ) emp(e) ON TRUE
  WHERE m.role = 'employee'
    AND COALESCE((e ->> 'archived')::boolean, FALSE) = FALSE
$$;

-- Login screen data for the signed-in employee. NULL when the caller is not an
-- active employee on the allowlist.
CREATE OR REPLACE FUNCTION public.employee_home(p_today DATE, p_tomorrow DATE)
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'employeeId', me.employee_id,
    'name', me.name,
    'phone', me.phone,
    'notifyWhatsapp', NULLIF(btrim(s.payload -> 'settings' ->> 'whatsapp'), ''),
    'companyName', NULLIF(btrim(s.payload -> 'settings' ->> 'company_name'), ''),
    'todayDate', p_today,
    'tomorrowDate', p_tomorrow,
    'today', app_private.apartments_for(me.employee_id, p_today),
    'tomorrow', app_private.apartments_for(me.employee_id, p_tomorrow)
  )
  FROM app_private.me_as_employee() me
  LEFT JOIN public.app_state s ON s.id = 'main'
$$;

-- Checks one tap: the caller is an active employee and is assigned to this
-- apartment on this date. Returns the outbox row to store, or NULL.
CREATE OR REPLACE FUNCTION public.clean_details(p_apartment_id TEXT, p_date DATE)
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'apartmentId', p_apartment_id,
    'date', p_date,
    'employeeId', me.employee_id,
    'employeeName', me.name,
    'employeePhone', me.phone,
    'apartmentName', place ->> 'name'
  )
  FROM app_private.me_as_employee() me
  CROSS JOIN LATERAL jsonb_array_elements(app_private.apartments_for(me.employee_id, p_date)) place
  WHERE place ->> 'apartmentId' = p_apartment_id
  LIMIT 1
$$;

-- Relay token check. The token is a GitHub secret; only its SHA-256 is stored here.
CREATE OR REPLACE FUNCTION app_private.relay_token_ok(p_token TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_token IS NOT NULL
    AND length(p_token) >= 32
    AND EXISTS (
      SELECT 1 FROM app_private.settings s
      WHERE s.outbox_relay_token_sha256 IS NOT NULL
        AND s.outbox_relay_token_sha256 = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    )
$$;

-- Stores a checked tap as PENDING. Duplicate taps are ignored.
-- Returns 'accepted' for a new row and 'already-recorded' for a repeat.
CREATE OR REPLACE FUNCTION public.outbox_store(p_token TEXT, p_row JSONB, p_clean_time TEXT)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  inserted INT;
BEGIN
  IF NOT app_private.relay_token_ok(p_token) THEN
    RAISE EXCEPTION 'relay token rejected' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.clean_outbox
    (apartment_id, date, employee_id, employee_name, employee_phone, apartment_name, clean_time)
  VALUES (
    p_row ->> 'apartmentId',
    (p_row ->> 'date')::date,
    p_row ->> 'employeeId',
    COALESCE(p_row ->> 'employeeName', ''),
    p_row ->> 'employeePhone',
    COALESCE(p_row ->> 'apartmentName', ''),
    p_clean_time
  )
  ON CONFLICT (apartment_id, date, employee_id) DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN CASE WHEN inserted > 0 THEN 'accepted' ELSE 'already-recorded' END;
END;
$$;

-- Oldest PENDING rows for the relay.
CREATE OR REPLACE FUNCTION public.outbox_pending(p_token TEXT, p_limit INT)
RETURNS SETOF public.clean_outbox
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT app_private.relay_token_ok(p_token) THEN
    RAISE EXCEPTION 'relay token rejected' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT * FROM public.clean_outbox
    WHERE status = 'PENDING'
    ORDER BY created_at
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
END;
$$;

-- Marks one row RELAYED. Returns true when this call changed it.
CREATE OR REPLACE FUNCTION public.outbox_mark_relayed(
  p_token TEXT, p_apartment_id TEXT, p_date DATE, p_employee_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  changed INT;
BEGIN
  IF NOT app_private.relay_token_ok(p_token) THEN
    RAISE EXCEPTION 'relay token rejected' USING ERRCODE = '42501';
  END IF;
  UPDATE public.clean_outbox
  SET status = 'RELAYED', relayed_at = NOW(), attempts = attempts + 1
  WHERE apartment_id = p_apartment_id AND date = p_date AND employee_id = p_employee_id
    AND status = 'PENDING';
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed > 0;
END;
$$;

-- Who may call what. Functions are executable by PUBLIC by default: take that away.
REVOKE ALL ON FUNCTION public.current_google_email() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_access() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.employee_home(DATE, DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.clean_details(TEXT, DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.outbox_store(TEXT, JSONB, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.outbox_pending(TEXT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.outbox_mark_relayed(TEXT, TEXT, DATE, TEXT) FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app_private FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.current_google_email() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_access() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.employee_home(DATE, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clean_details(TEXT, DATE) TO authenticated;
-- The relay runs without a user. The token inside each function is its key.
GRANT EXECUTE ON FUNCTION public.outbox_store(TEXT, JSONB, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outbox_pending(TEXT, INT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outbox_mark_relayed(TEXT, TEXT, DATE, TEXT) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Sign of life of the desktop app
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_heartbeat (
  device_id TEXT PRIMARY KEY CHECK (length(device_id) BETWEEN 8 AND 64),
  app_version TEXT,
  last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.app_heartbeat ENABLE ROW LEVEL SECURITY;

-- Read only for admins. Every write goes through the function below.
REVOKE ALL ON public.app_heartbeat FROM anon, authenticated;
GRANT SELECT ON public.app_heartbeat TO authenticated;

DROP POLICY IF EXISTS "admin_select_app_heartbeat" ON public.app_heartbeat;

CREATE POLICY "admin_select_app_heartbeat" ON public.app_heartbeat
  FOR SELECT TO authenticated USING (public.is_admin());

CREATE OR REPLACE FUNCTION app_private.require_admin()
RETURNS VOID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an admin can do this' USING ERRCODE = '42501';
  END IF;
END;
$$;

-- Adds one Krossbooking login (never its password). Returns the new id.
-- One row per desktop app installation, refreshed every 5 minutes while it is open.
CREATE OR REPLACE FUNCTION public.app_heartbeat_ping(p_device TEXT, p_version TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM app_private.require_admin();
  INSERT INTO public.app_heartbeat (device_id, app_version, last_seen)
  VALUES (p_device, left(p_version, 40), NOW())
  ON CONFLICT (device_id) DO UPDATE
    SET app_version = EXCLUDED.app_version, last_seen = EXCLUDED.last_seen;
END;
$$;

REVOKE ALL ON FUNCTION app_private.require_admin() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_heartbeat_ping(TEXT, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.app_heartbeat_ping(TEXT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- Delete a place or an employee permanently (admins only)
-- Only an archived one without any job. Its id is remembered, so that a device that was
-- offline cannot bring it back with its next upload.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_private.deleted_items (
  kind TEXT NOT NULL CHECK (kind IN ('place', 'employee')),
  id TEXT NOT NULL CHECK (id <> ''),
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (kind, id)
);
-- Not reachable through the API: only the functions below read and write it.
REVOKE ALL ON app_private.deleted_items FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.deleted_ids(p_kind TEXT)
RETURNS TEXT[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(array_agg(d.id ORDER BY d.id COLLATE "C"), ARRAY[]::TEXT[])
  FROM app_private.deleted_items d
  WHERE d.kind = p_kind
$$;

-- The entries of a JSON list whose id was not deleted, in the same order.
CREATE OR REPLACE FUNCTION app_private.without_ids(p_list JSONB, p_ids TEXT[])
RETURNS JSONB
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(x.item ORDER BY x.position), '[]'::jsonb)
  FROM jsonb_array_elements(p_list) WITH ORDINALITY AS x(item, position)
  WHERE NOT COALESCE(x.item ->> 'id' = ANY (p_ids), FALSE)
$$;

-- Keeps deleted places and employees out of every upload, and tells the devices about them
-- in payload.deleted. Jobs are never touched.
CREATE OR REPLACE FUNCTION app_private.app_state_keep_deleted()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  places TEXT[] := app_private.deleted_ids('place');
  employees TEXT[] := app_private.deleted_ids('employee');
BEGIN
  -- Only this database decides what is deleted.
  NEW.payload := NEW.payload - 'deleted';
  IF cardinality(places) + cardinality(employees) = 0 THEN
    RETURN NEW;
  END IF;
  IF jsonb_typeof(NEW.payload -> 'properties') = 'array' THEN
    NEW.payload := jsonb_set(NEW.payload, '{properties}',
      app_private.without_ids(NEW.payload -> 'properties', places));
  END IF;
  IF jsonb_typeof(NEW.payload -> 'employees') = 'array' THEN
    NEW.payload := jsonb_set(NEW.payload, '{employees}',
      app_private.without_ids(NEW.payload -> 'employees', employees));
  END IF;
  IF jsonb_typeof(NEW.payload -> 'default_schedule') = 'object' THEN
    NEW.payload := jsonb_set(NEW.payload, '{default_schedule}',
      (NEW.payload -> 'default_schedule') - places);
  END IF;
  NEW.payload := jsonb_set(NEW.payload, '{deleted}',
    jsonb_build_object('places', to_jsonb(places), 'employees', to_jsonb(employees)));
  RETURN NEW;
END;
$$;

-- By name before app_state_reject_empty_trg, so that one still checks what is really saved.
DROP TRIGGER IF EXISTS app_state_keep_deleted_trg ON public.app_state;
CREATE TRIGGER app_state_keep_deleted_trg
  BEFORE INSERT OR UPDATE ON public.app_state
  FOR EACH ROW EXECUTE FUNCTION app_private.app_state_keep_deleted();

-- A job that the owner can see somewhere: in the Schedule, the reports or the totals. Not a
-- day he cleared again, and not a job that Krossbooking took back before anyone was assigned.
CREATE OR REPLACE FUNCTION app_private.is_real_job(p_job JSONB)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  SELECT COALESCE(p_job ->> 'status', '') <> 'cancelled'
    AND NOT (
      COALESCE(p_job -> 'job_assignments', '[]'::jsonb) = '[]'::jsonb
      AND COALESCE(p_job -> 'krossbooking' -> 'listed_on' = '[]'::jsonb, FALSE)
    )
$$;

-- p_kind: 'place' or 'employee'. Returns {"status": ...}:
--   deleted       it is gone (also when it was deleted before)
--   has_jobs      nothing changed; "past" and "planned" say how many jobs it has
--   not_archived  nothing changed
--   not_found     nothing changed
CREATE OR REPLACE FUNCTION public.delete_permanently(p_kind TEXT, p_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  -- The cleaning days are days in Italy.
  today TEXT := to_char(NOW() AT TIME ZONE 'Europe/Rome', 'YYYY-MM-DD');
  state JSONB;
  item JSONB;
  past INT;
  planned INT;
BEGIN
  PERFORM app_private.require_admin();
  IF p_kind IS NULL OR p_kind NOT IN ('place', 'employee') THEN
    RAISE EXCEPTION 'Unknown kind' USING ERRCODE = '22023';
  END IF;

  -- The lock keeps uploads of other devices waiting until the check and the delete are done.
  SELECT s.payload INTO state FROM public.app_state s WHERE s.id = 'main' FOR UPDATE;
  SELECT x INTO item
  FROM jsonb_array_elements(COALESCE(
    state -> CASE p_kind WHEN 'place' THEN 'properties' ELSE 'employees' END, '[]'::jsonb)) x
  WHERE x ->> 'id' = p_id
  LIMIT 1;

  IF item IS NULL THEN
    RETURN jsonb_build_object('status',
      CASE WHEN p_id = ANY (app_private.deleted_ids(p_kind)) THEN 'deleted' ELSE 'not_found' END);
  END IF;
  IF COALESCE(item ->> 'archived', 'false') <> 'true' THEN
    RETURN jsonb_build_object('status', 'not_archived');
  END IF;

  SELECT count(*) FILTER (WHERE COALESCE(j ->> 'date', '') < today),
         count(*) FILTER (WHERE COALESCE(j ->> 'date', '') >= today)
  INTO past, planned
  FROM jsonb_array_elements(COALESCE(state -> 'jobs', '[]'::jsonb)) j
  WHERE app_private.is_real_job(j)
    AND CASE p_kind
      WHEN 'place' THEN j ->> 'property_id' = p_id
      ELSE EXISTS (
        SELECT 1 FROM jsonb_array_elements(COALESCE(j -> 'job_assignments', '[]'::jsonb)) a
        WHERE a ->> 'employee_id' = p_id)
    END;
  IF past + planned > 0 THEN
    RETURN jsonb_build_object('status', 'has_jobs', 'past', past, 'planned', planned);
  END IF;

  INSERT INTO app_private.deleted_items (kind, id) VALUES (p_kind, p_id)
  ON CONFLICT (kind, id) DO NOTHING;
  IF p_kind = 'employee' THEN
    DELETE FROM public.access_allowlist a WHERE a.employee_id = p_id AND a.role = 'employee';
  END IF;
  -- The trigger above takes the item out.
  UPDATE public.app_state s SET updated_at = NOW() WHERE s.id = 'main';
  RETURN jsonb_build_object('status', 'deleted');
END;
$$;

REVOKE ALL ON FUNCTION app_private.deleted_ids(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.without_ids(JSONB, TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.app_state_keep_deleted() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.is_real_job(JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_permanently(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_permanently(TEXT, TEXT) TO authenticated;

-- Lets the API see the new function at once.
NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- The owner's phone page and its alert "New check-in today" (admins only)
-- ---------------------------------------------------------------------------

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

-- ---------------------------------------------------------------------------
-- Optional older multi-table schema (unused by the app). Kept so old projects
-- keep their data; locked to admins.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.properties (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  beds INTEGER DEFAULT 0,
  amount DECIMAL(10,2) DEFAULT 0,
  bedsheet_cost DECIMAL(10,2) DEFAULT 0,
  product_cost DECIMAL(10,2) DEFAULT 0,
  archived BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.employees (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  color_code TEXT DEFAULT '#0d9488',
  archived BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.jobs (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL,
  date DATE NOT NULL,
  status TEXT DEFAULT 'pending',
  linen_cost DECIMAL(10,2) DEFAULT 0,
  product_cost DECIMAL(10,2) DEFAULT 0,
  charged_amount DECIMAL(10,2) DEFAULT 0,
  place_name TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.job_assignments (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL,
  employee_name TEXT NOT NULL DEFAULT '',
  UNIQUE(job_id, employee_id)
);

ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.properties, public.employees, public.jobs, public.job_assignments FROM anon;
