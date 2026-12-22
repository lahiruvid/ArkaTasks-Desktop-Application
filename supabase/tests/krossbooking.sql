-- Krossbooking tables and functions. Run by run.sh against a throwaway database.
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

CREATE FUNCTION test.place(p_id TEXT, p_name TEXT, p_single INT, p_double INT) RETURNS JSONB LANGUAGE sql AS $$
  SELECT jsonb_build_object('external_id', p_id, 'name', p_name, 'single_beds', p_single, 'double_beds', p_double);
$$;

-- ---------------------------------------------------------------- who may do what
SET ROLE anon;
SELECT test.fails('SELECT * FROM public.kb_accounts', '42501', 'anon cannot read kb_accounts');
SELECT test.fails('SELECT * FROM public.kb_properties', '42501', 'anon cannot read kb_properties');
SELECT test.fails($$SELECT public.kb_add_account('a','hotel','u')$$, '42501', 'anon cannot add a login');
SELECT test.fails($$SELECT public.app_heartbeat_ping('device-0001','1')$$, '42501', 'anon cannot send a heartbeat');
RESET ROLE;

SELECT test.sign_in('anna@example.com');
SET ROLE authenticated;
SELECT test.fails($$SELECT public.kb_add_account('a','hotel','u')$$, '42501', 'an employee cannot add a login');
SELECT test.fails($$SELECT public.kb_apply_sync(gen_random_uuid(), '[]', '1')$$, '42501', 'an employee cannot save a sync');
SELECT test.fails($$SELECT public.kb_report_error(gen_random_uuid(), 'x', '1')$$, '42501', 'an employee cannot report an error');
SELECT test.fails($$SELECT public.kb_delete_account(gen_random_uuid())$$, '42501', 'an employee cannot delete a login');
SELECT test.fails($$SELECT app_private.require_admin()$$, '42501', 'app_private is not reachable');
RESET ROLE;

SELECT test.sign_in('owner@example.com');
SET ROLE authenticated;
SELECT test.fails($$INSERT INTO public.kb_accounts (label, hotel_id, username) VALUES ('a','b','c')$$, '42501',
  'an admin cannot write the table directly');
SELECT test.fails($$UPDATE public.kb_properties SET name = 'x'$$, '42501', 'an admin cannot change pulled places directly');

-- ---------------------------------------------------------------- logins
SELECT public.kb_add_account(' Main ', ' Demo-Hotel ', ' sub1 ') AS a1 \gset
SELECT public.kb_add_account('Second', 'other-hotel', 'sub1') AS a2 \gset
SELECT test.ok((SELECT (label, hotel_id, username, enabled, last_status) = ('Main', 'demo-hotel', 'sub1', TRUE, 'never')
  FROM public.kb_accounts WHERE id = :'a1'), 'a login is trimmed and lower-cased');
SELECT test.fails($$SELECT public.kb_add_account('Again','demo-hotel','sub1')$$, '23505', 'the same login twice is refused');
SELECT test.fails($$SELECT public.kb_add_account('Bad','evil.example.com/x','sub1')$$, '22023', 'a hotel ID that is not a subdomain is refused');
SELECT test.fails($$SELECT public.kb_add_account('  ','hotel','sub1')$$, '22023', 'an empty label is refused');
SELECT public.kb_update_account(:'a2', 'Second hotel', FALSE);
SELECT test.ok((SELECT (label, enabled) = ('Second hotel', FALSE) FROM public.kb_accounts WHERE id = :'a2'), 'label and switch can be changed');
SELECT test.fails($$SELECT public.kb_update_account(gen_random_uuid(), 'x', TRUE)$$, 'P0002', 'updating a missing login fails');

-- ---------------------------------------------------------------- sync
SELECT test.ok(public.kb_apply_sync(:'a1',
  jsonb_build_array(test.place('1','Aurora',1,2), test.place('2','Belvedere',0,1), test.place('3','Corte',2,0)), '1.0.0')
  = '{"found":3,"new":3,"removed":0}', 'first sync finds three new places');
SELECT test.ok(public.kb_apply_sync(:'a1',
  jsonb_build_array(test.place('1','Aurora',1,2), test.place('2','Belvedere',0,1), test.place('3','Corte',2,0)), '1.0.0')
  = '{"found":3,"new":0,"removed":0}', 'the same sync again adds nothing');
SELECT test.ok((SELECT count(*) = 3 FROM public.kb_properties), 'no copies');
SELECT test.ok((SELECT source_key = 'kb:demo-hotel:1' FROM public.kb_properties WHERE external_id = '1'), 'the source key has hotel and id');
SELECT test.ok(public.kb_apply_sync(:'a1',
  jsonb_build_array(test.place('1','Aurora Suite',1,3), test.place('4','Duomo',1,0)), '1.0.0')
  = '{"found":2,"new":1,"removed":2}', 'rename, one new, two gone');
SELECT test.ok((SELECT (name, double_beds, removed) = ('Aurora Suite', 3, FALSE) FROM public.kb_properties WHERE external_id = '1'), 'the rename and beds are saved');
SELECT test.ok((SELECT bool_and(removed) FROM public.kb_properties WHERE external_id IN ('2','3')), 'missing places are marked removed, not deleted');
SELECT test.ok(public.kb_apply_sync(:'a1',
  jsonb_build_array(test.place('1','Aurora Suite',1,3), test.place('2','Belvedere',0,1), test.place('4','Duomo',1,0)), '1.0.0')
  = '{"found":3,"new":0,"removed":0}', 'a place that came back is not new');
SELECT test.ok((SELECT NOT removed FROM public.kb_properties WHERE external_id = '2'), 'and is no longer marked removed');
SELECT test.ok((SELECT last_status = 'ok' AND last_sync_at IS NOT NULL FROM public.kb_accounts WHERE id = :'a1'), 'the login shows OK');

-- ---------------------------------------------------------------- all or nothing
SELECT count(*) AS logs_before FROM public.sync_log \gset
SELECT test.fails(format($$SELECT public.kb_apply_sync(%L, %L, '1.0.0')$$, :'a1',
  jsonb_build_array(test.place('9','Good',1,1), test.place('10','  ',1,1))), '23502', 'one bad place fails the whole sync');
SELECT test.fails(format($$SELECT public.kb_apply_sync(%L, %L, '1.0.0')$$, :'a1',
  jsonb_build_array(test.place('9','Good',1,1), test.place('9','Twice',1,1))), '21000', 'the same place twice fails the whole sync');
SELECT test.fails(format($$SELECT public.kb_apply_sync(%L, '[]', '1.0.0')$$, :'a1'), '22023', 'an empty answer changes nothing');
SELECT test.fails($$SELECT public.kb_apply_sync(gen_random_uuid(), '[]', '1.0.0')$$, 'P0002', 'an unknown login fails');
SELECT test.ok((SELECT count(*) = 0 FROM public.kb_properties WHERE external_id IN ('9','10')), 'nothing of a failed sync is kept');
SELECT test.ok((SELECT count(*) = 3 FROM public.kb_properties WHERE NOT removed), 'the places before it are unchanged');
SELECT test.ok((SELECT count(*) = :logs_before FROM public.sync_log), 'a rolled-back sync leaves no OK row in the log');
SELECT public.kb_report_error(:'a1', repeat('x', 900), '1.0.0');
SELECT test.ok((SELECT last_status = 'error' AND length(last_error) = 300 FROM public.kb_accounts WHERE id = :'a1'), 'the error is shown, cut to 300 characters');
SELECT test.ok((SELECT NOT ok AND app_version = '1.0.0' FROM public.sync_log ORDER BY id DESC LIMIT 1), 'and logged');

-- ---------------------------------------------------------------- two logins, removal, heartbeat
SELECT test.ok(public.kb_apply_sync(:'a2', jsonb_build_array(test.place('1','Other 1',1,0)), '1.0.0') = '{"found":1,"new":1,"removed":0}',
  'the same id in another hotel is another place');
SELECT public.kb_delete_account(:'a1');
SELECT test.ok((SELECT bool_and(removed) AND bool_and(account_id IS NULL) AND count(*) = 4 FROM public.kb_properties
  WHERE source_key LIKE 'kb:demo-hotel:%'), 'a deleted login leaves its places, marked removed');
SELECT test.ok((SELECT NOT removed FROM public.kb_properties WHERE source_key = 'kb:other-hotel:1'), 'the other login is untouched');
SELECT public.app_heartbeat_ping('device-0001', '1.0.0');
SELECT public.app_heartbeat_ping('device-0001', '1.0.1');
SELECT test.ok((SELECT count(*) = 1 AND max(app_version) = '1.0.1' FROM public.app_heartbeat), 'one heartbeat row per device');
RESET ROLE;

SELECT test.sign_in('anna@example.com');
SET ROLE authenticated;
SELECT test.ok((SELECT count(*) = 0 FROM public.kb_accounts), 'an employee sees no logins');
SELECT test.ok((SELECT count(*) = 0 FROM public.kb_properties), 'an employee sees no pulled places');
SELECT test.ok((SELECT count(*) = 0 FROM public.sync_log), 'an employee sees no log');
RESET ROLE;
