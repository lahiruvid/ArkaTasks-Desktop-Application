-- What the SQL tests share. Run by run.sh before them.
\set ON_ERROR_STOP on
\set QUIET on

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
