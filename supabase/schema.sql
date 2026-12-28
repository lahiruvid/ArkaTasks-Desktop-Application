-- =============================================================================
-- ArkaTasks: Supabase schema. Same file on every branch.
-- Run it in Supabase -> SQL Editor, or with the "Supabase setup" GitHub workflow.
-- Safe to re-run.
--
-- Sign-in is Google only (Supabase Auth, Google provider). No passwords are stored.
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
