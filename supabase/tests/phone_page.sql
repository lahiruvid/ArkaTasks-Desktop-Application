-- The owner's phone page and its alerts. Run by run.sh against a throwaway database.
\set ON_ERROR_STOP on
\set QUIET on

INSERT INTO public.access_allowlist (email, role, employee_id, display_name) VALUES
  ('owner@example.com', 'admin', NULL, 'Owner'),
  ('anna@example.com', 'employee', 'e_anna', 'Anna')
ON CONFLICT DO NOTHING;

-- One cleaning of today. p_added: the check-in of today was added later.
CREATE FUNCTION test.cleaning(p_id TEXT, p_added BOOLEAN, p_extra JSONB DEFAULT '{}') RETURNS JSONB
LANGUAGE sql AS $$
  SELECT jsonb_build_object(
    'id', p_id, 'property_id', 'p_' || p_id, 'place_name', 'Place ' || p_id,
    'date', app_private.italy_today(), 'status', 'pending', 'single_beds', 1, 'double_beds', 2,
    'job_assignments', '[{"employee_id":"e_anna","employee_name":"Old name"}]'::jsonb,
    'krossbooking', jsonb_strip_nulls(jsonb_build_object(
      'listed_on', jsonb_build_array(app_private.italy_today()),
      'check_out', '10:00', 'check_in_date', app_private.italy_today(),
      'check_in_time', '15:00', 'guests', 4,
      'check_in_added_at', CASE WHEN p_added THEN '2026-12-30T12:00:00Z' END))) || p_extra
$$;
CREATE FUNCTION test.plan(VARIADIC p_jobs JSONB[]) RETURNS VOID LANGUAGE sql AS $$
  UPDATE public.app_state SET payload = jsonb_build_object(
    'properties', '[{"id":"p_a"}]'::jsonb,
    'employees', '[{"id":"e_anna","name":"Anna Example","color_code":"#0d9488"}]'::jsonb,
    'settings', '{"company_name":"Example Cleaning"}'::jsonb,
    'jobs', to_jsonb(p_jobs)) WHERE id = 'main'
$$;
-- The tests change the plan between the steps of the owner.
ALTER FUNCTION test.plan(JSONB[]) SECURITY DEFINER;
ALTER FUNCTION test.cleaning(TEXT, BOOLEAN, JSONB) SECURITY DEFINER;

SELECT test.plan(test.cleaning('a', TRUE), test.cleaning('b', FALSE),
  test.cleaning('gone', TRUE, '{"status":"cancelled"}'),
  test.cleaning('later', TRUE, '{"date":"2099-01-01"}'),
  test.cleaning('empty', FALSE, '{"krossbooking":null,"job_assignments":[]}'));

-- ---------------------------------------------------------------- who may do what
SET ROLE anon;
SELECT test.fails('SELECT public.phone_day()', '42501', 'anon cannot read the phone page');
SELECT test.fails('SELECT public.phone_alerts_take()', '42501', 'anon cannot take alerts');
RESET ROLE;

SELECT test.sign_in('anna@example.com');
SET ROLE authenticated;
SELECT test.fails(call, '42501', 'an employee cannot call ' || call) FROM unnest(ARRAY[
  'SELECT public.phone_day()', $$SELECT public.phone_alert_seen('a')$$,
  $$SELECT public.phone_subscribe('https://x','','')$$,
  $$SELECT public.phone_unsubscribe('https://x')$$, 'SELECT public.phone_synced(0)',
  'SELECT public.phone_last_sync()', 'SELECT public.phone_alerts_take()',
  $$SELECT public.phone_alerts_done('{}','{}','{}')$$]) call;
SELECT test.fails('SELECT * FROM app_private.phone_subscriptions', '42501', 'the phones are not reachable');
RESET ROLE;

-- ---------------------------------------------------------------- the page
SELECT test.sign_in('owner@example.com');
SET ROLE authenticated;
SELECT test.fails('SELECT * FROM app_private.phone_alerts', '42501', 'not even for an admin');
SELECT test.ok((SELECT jsonb_agg(p ->> 'jobId' ORDER BY p ->> 'jobId') = '["a","b"]'
  FROM jsonb_array_elements(public.phone_day() -> 'places') p), 'only the cleanings of today');
SELECT test.ok((SELECT p @> '{"name":"Place a","singleBeds":1,"doubleBeds":2,"checkOut":"10:00",
    "checkInTime":"15:00","guests":4,"isNew":true,"isCleaned":false,"isKrossbooking":true,
    "cleaners":[{"name":"Anna Example","color":"#0d9488"}]}'
  FROM jsonb_array_elements(public.phone_day() -> 'places') p WHERE p ->> 'jobId' = 'a'),
  'a place with everything the card shows');
SELECT test.ok(NOT (SELECT (p ->> 'isNew')::boolean
  FROM jsonb_array_elements(public.phone_day() -> 'places') p WHERE p ->> 'jobId' = 'b'),
  'a check-in that was known before is not new');
SELECT test.ok(public.phone_day() ->> 'syncedAt' IS NULL, 'no sync yet');
SELECT public.phone_synced(1);
SELECT test.ok(public.phone_last_sync() IS NULL AND (public.phone_day() ->> 'failed')::int = 1,
  'a sync with a failed account is not a good one');
SELECT public.phone_synced(0);
SELECT test.ok(public.phone_last_sync() > NOW() - INTERVAL '1 minute', 'a good sync');

-- ---------------------------------------------------------------- the alerts
SELECT test.ok(public.phone_alerts_take() @> '{"alerts":[],"phones":[]}', 'nothing is taken without a phone');
SELECT test.fails($$SELECT public.phone_subscribe('http://push.example.test', repeat('k', 87), repeat('a', 22))$$,
  '23514', 'only https');
SELECT public.phone_subscribe('https://push.example.test/1', repeat('k', 87), repeat('a', 22));
SELECT public.phone_subscribe('https://push.example.test/1', repeat('n', 87), repeat('a', 22));
CREATE TEMP TABLE first_take AS SELECT public.phone_alerts_take() AS t;
SELECT test.ok((SELECT t -> 'alerts' = '[{"jobId":"a","place":"Place a","time":"15:00"}]'
  AND jsonb_array_length(t -> 'phones') = 1 AND t -> 'phones' -> 0 ->> 'p256dh' LIKE 'n%'
  AND (t ->> 'unseen')::int = 1 FROM first_take), 'the new check-in for the phone, with its newest key');
SELECT test.ok(public.phone_alerts_take() -> 'alerts' = '[]', 'a second computer does not send it too');
SELECT public.phone_alerts_done('{}', '{a}', '{}');
SELECT test.ok(jsonb_array_length(public.phone_alerts_take() -> 'alerts') = 1, 'a failed one is sent again');
SELECT public.phone_alerts_done('{a}', '{}', '{}');
SELECT test.ok(public.phone_alerts_take() -> 'alerts' = '[]', 'a sent one is not');
SELECT test.ok((public.phone_alerts_take() ->> 'unseen')::int = 1, 'it is still unseen');
SELECT public.phone_alert_seen('a');
SELECT public.phone_alert_seen('b');
SELECT test.ok((public.phone_alerts_take() ->> 'unseen')::int = 0, 'the owner pressed OK');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.phone_day() -> 'places') p
  WHERE (p ->> 'isNew')::boolean), 'and the red card is gone');

SELECT test.plan(test.cleaning('a', FALSE), test.cleaning('b', FALSE));
SELECT test.ok(public.phone_alerts_take() -> 'alerts' = '[]', 'the check-in was cancelled');
SELECT test.plan(test.cleaning('a', TRUE), test.cleaning('b', TRUE, '{"status":"completed"}'));
SELECT test.ok((SELECT jsonb_agg(x ->> 'jobId') = '["a"]' FROM
  jsonb_array_elements(public.phone_alerts_take() -> 'alerts') x),
  'it came back, so it is new again. A cleaned place needs no alert');
SELECT public.phone_alerts_done('{}', '{a}', '{https://push.example.test/1}');
SELECT test.ok(public.phone_alerts_take() -> 'alerts' = '[]', 'a phone that is gone gets nothing');
SELECT public.phone_subscribe('https://push.example.test/2', repeat('k', 87), repeat('a', 22));
SELECT test.ok(jsonb_array_length(public.phone_alerts_take() -> 'alerts') = 1, 'a new phone gets what waits');
SELECT public.phone_unsubscribe('https://push.example.test/2');
RESET ROLE;
SELECT test.ok((SELECT count(*) = 0 FROM app_private.phone_subscriptions), 'alerts off');
