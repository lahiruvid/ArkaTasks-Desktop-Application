-- "Delete permanently" for places and employees. Run by run.sh against a throwaway database.
\set ON_ERROR_STOP on
\set QUIET on

INSERT INTO public.access_allowlist (email, role, employee_id, display_name) VALUES
  ('mistake@example.com', 'employee', 'e_mistake', 'Mistake')
ON CONFLICT DO NOTHING;

CREATE FUNCTION test.day(p_from_today INT) RETURNS TEXT LANGUAGE sql AS $$
  SELECT to_char((NOW() AT TIME ZONE 'Europe/Rome')::date + p_from_today, 'YYYY-MM-DD')
$$;
CREATE FUNCTION test.has(p_list TEXT, p_id TEXT) RETURNS BOOLEAN LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_state s, jsonb_array_elements(s.payload -> p_list) x
                 WHERE s.id = 'main' AND x ->> 'id' = p_id)
$$;
CREATE FUNCTION test.jobs() RETURNS JSONB LANGUAGE sql AS $$
  SELECT payload -> 'jobs' FROM public.app_state WHERE id = 'main'
$$;

CREATE TABLE test.data (payload JSONB);
GRANT SELECT ON test.data TO authenticated;
INSERT INTO test.data VALUES (jsonb_build_object(
  'properties', jsonb_build_array(
    jsonb_build_object('id', 'p_used', 'name', 'Used', 'archived', true),
    jsonb_build_object('id', 'p_planned', 'name', 'Planned', 'archived', true),
    jsonb_build_object('id', 'p_active', 'name', 'Active', 'archived', false),
    jsonb_build_object('id', 'p_cleared', 'name', 'Cleared', 'archived', true),
    jsonb_build_object('id', 'p_mistake', 'name', 'Mistake', 'archived', true)),
  'employees', jsonb_build_array(
    jsonb_build_object('id', 'e_anna', 'name', 'Anna', 'archived', true),
    jsonb_build_object('id', 'e_mistake', 'name', 'Mistake', 'archived', true)),
  'default_schedule', '{"p_mistake": [], "p_active": ["e_anna"]}'::jsonb,
  'jobs', jsonb_build_array(
    jsonb_build_object('id', 'j1', 'property_id', 'p_used', 'date', test.day(-9), 'status', 'completed',
      'job_assignments', '[{"employee_id": "e_anna"}]'::jsonb, 'charged_amount', 40),
    jsonb_build_object('id', 'j2', 'property_id', 'p_used', 'date', test.day(-2), 'status', 'pending',
      'job_assignments', '[{"employee_id": "e_anna"}]'::jsonb, 'charged_amount', 40),
    jsonb_build_object('id', 'j3', 'property_id', 'p_planned', 'date', test.day(3), 'status', 'pending',
      'job_assignments', '[]'::jsonb),
    -- Not in the Schedule, the reports or the totals:
    jsonb_build_object('id', 'j4', 'property_id', 'p_cleared', 'date', test.day(-1), 'status', 'cancelled',
      'job_assignments', '[]'::jsonb),
    jsonb_build_object('id', 'j5', 'property_id', 'p_cleared', 'date', test.day(1), 'status', 'pending',
      'job_assignments', '[]'::jsonb, 'krossbooking', '{"listed_on": []}'::jsonb))));

-- ---------------------------------------------------------------- who may do it
SET ROLE anon;
SELECT test.fails($$SELECT public.delete_permanently('place', 'p_mistake')$$, '42501', 'anon cannot delete');
RESET ROLE;

SELECT test.sign_in('owner@example.com');
SET ROLE authenticated;
UPDATE public.app_state SET payload = (SELECT payload FROM test.data) WHERE id = 'main';
SELECT test.ok(NOT (SELECT payload ? 'deleted' FROM public.app_state), 'nothing is deleted at first');
RESET ROLE;

SELECT test.sign_in('anna@example.com');
SET ROLE authenticated;
SELECT test.fails($$SELECT public.delete_permanently('place', 'p_mistake')$$, '42501', 'an employee cannot delete a place');
SELECT test.fails($$SELECT public.delete_permanently('employee', 'e_mistake')$$, '42501', 'an employee cannot delete an employee');
SELECT test.fails('SELECT * FROM app_private.deleted_items', '42501', 'the list of deleted ids is not reachable');
RESET ROLE;

-- ---------------------------------------------------------------- the owner
SELECT test.sign_in('owner@example.com');
SET ROLE authenticated;
SELECT test.ok(public.delete_permanently('place', 'p_used') = '{"status": "has_jobs", "past": 2, "planned": 0}',
  'a place with past jobs stays');
SELECT test.ok(public.delete_permanently('place', 'p_planned') = '{"status": "has_jobs", "past": 0, "planned": 1}',
  'a place with a planned job stays');
SELECT test.ok(public.delete_permanently('employee', 'e_anna') = '{"status": "has_jobs", "past": 2, "planned": 0}',
  'an employee with past jobs stays');
SELECT test.ok(public.delete_permanently('place', 'p_active') = '{"status": "not_archived"}', 'only an archived place');
SELECT test.ok(public.delete_permanently('place', 'p_unknown') = '{"status": "not_found"}', 'an unknown place');
SELECT test.fails($$SELECT public.delete_permanently('job', 'j1')$$, '22023', 'nothing else can be deleted');
SELECT test.ok((SELECT payload FROM public.app_state) = (SELECT payload FROM test.data), 'all of that changed nothing');

SELECT test.ok(public.delete_permanently('place', 'p_mistake') = '{"status": "deleted"}', 'a place without jobs is deleted');
SELECT test.ok(public.delete_permanently('place', 'p_mistake') = '{"status": "deleted"}', 'deleting it again is fine');
SELECT test.ok(public.delete_permanently('place', 'p_cleared') = '{"status": "deleted"}', 'a cleared day is no job');
SELECT test.ok(public.delete_permanently('employee', 'e_mistake') = '{"status": "deleted"}', 'an employee without jobs is deleted');
SELECT test.ok(NOT test.has('properties', 'p_mistake') AND NOT test.has('employees', 'e_mistake'), 'both are gone');
SELECT test.ok(test.has('properties', 'p_used') AND test.has('properties', 'p_active') AND test.has('employees', 'e_anna'),
  'the others are there');
SELECT test.ok(test.jobs() = (SELECT payload -> 'jobs' FROM test.data), 'no job changed');
SELECT test.ok((SELECT payload -> 'deleted' = '{"places": ["p_cleared", "p_mistake"], "employees": ["e_mistake"]}'
                FROM public.app_state), 'the devices are told');
SELECT test.ok((SELECT payload -> 'default_schedule' = '{"p_active": ["e_anna"]}' FROM public.app_state),
  'it leaves the default schedule');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.access_allowlist WHERE employee_id = 'e_mistake'),
  'a deleted employee cannot sign in');

-- An old version of the app, or a device that was offline, uploads its own copy.
UPDATE public.app_state SET payload = (SELECT payload FROM test.data) WHERE id = 'main';
SELECT test.ok(NOT test.has('properties', 'p_mistake') AND NOT test.has('employees', 'e_mistake'),
  'an old copy does not bring them back');
UPDATE public.app_state SET payload = (SELECT payload || '{"deleted": {"places": ["p_used"]}}' FROM test.data);
SELECT test.ok(test.has('properties', 'p_used'), 'an upload cannot declare a place deleted');
SELECT test.fails($$UPDATE public.app_state SET payload = '{"properties":[],"employees":[],"jobs":[]}'$$, 'P0001',
  'an empty upload is still refused');
RESET ROLE;
