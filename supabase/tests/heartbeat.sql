-- The sign of life of the desktop app. Run by run.sh against a throwaway database.
\set ON_ERROR_STOP on
\set QUIET on

INSERT INTO public.access_allowlist (email, role, employee_id, display_name) VALUES
  ('owner@example.com', 'admin', NULL, 'Owner'),
  ('anna@example.com', 'employee', 'e_anna', 'Anna')
ON CONFLICT DO NOTHING;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO anon, authenticated;

CREATE FUNCTION test.sign_in(p_email TEXT) RETURNS VOID LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object(
    'email', p_email, 'role', 'authenticated',
    'app_metadata', jsonb_build_object('provider', 'google', 'providers', '["google"]'::jsonb))::text, false);
$$;

CREATE FUNCTION test.ok(p_condition BOOLEAN, p_what TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_condition IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_what; END IF;
  RAISE NOTICE 'ok: %', p_what;
END $$;

-- Runs a statement that must fail with this SQLSTATE.
CREATE FUNCTION test.fails(p_sql TEXT, p_state TEXT, p_what TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    PERFORM test.ok(SQLSTATE = p_state, p_what || ' (' || SQLSTATE || ' ' || SQLERRM || ')');
    RETURN;
  END;
  RAISE EXCEPTION 'FAILED: % did not fail', p_what;
END $$;

-- ---------------------------------------------------------------- who may do what
SET ROLE anon;
SELECT test.fails('SELECT * FROM public.app_heartbeat', '42501', 'anon cannot read heartbeats');
SELECT test.fails($$SELECT public.app_heartbeat_ping('device-0001','1')$$, '42501', 'anon cannot send a heartbeat');
RESET ROLE;

SELECT test.sign_in('anna@example.com');
SET ROLE authenticated;
SELECT test.fails($$SELECT public.app_heartbeat_ping('device-0001','1')$$, '42501', 'an employee cannot send a heartbeat');
SELECT test.fails($$SELECT app_private.require_admin()$$, '42501', 'app_private is not reachable');
RESET ROLE;

-- ---------------------------------------------------------------- the owner
SELECT test.sign_in('owner@example.com');
SET ROLE authenticated;
SELECT test.fails($$INSERT INTO public.app_heartbeat (device_id) VALUES ('device-0001')$$, '42501',
  'an admin cannot write the table directly');
SELECT public.app_heartbeat_ping('device-0001', '1.0.0');
SELECT public.app_heartbeat_ping('device-0001', '1.0.1');
SELECT test.ok((SELECT count(*) = 1 AND max(app_version) = '1.0.1' FROM public.app_heartbeat), 'one heartbeat row per device');
RESET ROLE;

SELECT test.sign_in('anna@example.com');
SET ROLE authenticated;
SELECT test.ok((SELECT count(*) = 0 FROM public.app_heartbeat), 'an employee sees no heartbeat');
RESET ROLE;
