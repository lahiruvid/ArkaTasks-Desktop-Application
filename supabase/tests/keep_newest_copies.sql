-- Only the newest 50 copies of the data stay. Run by run.sh against a throwaway database.
\set ON_ERROR_STOP on
\set QUIET on

CREATE FUNCTION test.copies() RETURNS TEXT LANGUAGE sql AS $$
  SELECT count(*) || ' from ' || min(summary::int) || ' to ' || max(summary::int)
  FROM public.app_state_history
$$;

TRUNCATE public.app_state_history;
SELECT test.sign_in('owner@example.com');
SET ROLE authenticated;
-- As the app does it: one copy for each upload.
DO $$
BEGIN
  FOR n IN 1..50 LOOP
    INSERT INTO public.app_state_history (payload, summary) VALUES ('{}', n::text);
  END LOOP;
END $$;
SELECT test.ok(test.copies() = '50 from 1 to 50', '50 copies stay');
INSERT INTO public.app_state_history (payload, summary) VALUES ('{}', '51');
SELECT test.ok(test.copies() = '50 from 2 to 51', 'the next one takes the oldest away');
INSERT INTO public.app_state_history (payload, summary)
  SELECT '{}', n::text FROM generate_series(52, 60) n;
SELECT test.ok(test.copies() = '50 from 11 to 60', 'also when several arrive at once');
RESET ROLE;

SELECT test.sign_in('anna@example.com');
SET ROLE authenticated;
SELECT test.fails($$INSERT INTO public.app_state_history (payload, summary) VALUES ('{}', '99')$$,
  '42501', 'an employee cannot add a copy');
SELECT test.fails('SELECT app_private.keep_newest_copies()', '42501', 'nobody can call the function');
RESET ROLE;
SELECT test.ok(test.copies() = '50 from 11 to 60', 'and takes none away');

-- A database that is full of copies from before
ALTER TABLE public.app_state_history DISABLE TRIGGER USER;
INSERT INTO public.app_state_history (payload, summary)
  SELECT jsonb_build_object('text', repeat(md5(n::text), 2000)), n::text FROM generate_series(61, 400) n;
SELECT test.ok(test.copies() = '390 from 11 to 400', 'without the migration all of them stay');
CREATE TABLE test.before AS SELECT pg_total_relation_size('public.app_state_history') AS size;
CREATE TABLE test.newest AS SELECT * FROM public.app_state_history ORDER BY id DESC LIMIT 50;
INSERT INTO public.app_full_backups (payload, summary) VALUES ('{}', 'daily');
\ir ../migrations/20261225_keep_newest_copies.sql
SELECT test.ok(test.copies() = '50 from 351 to 400', 'the migration keeps the newest 50');
SELECT test.ok(NOT EXISTS (SELECT * FROM test.newest EXCEPT SELECT * FROM public.app_state_history),
  'as they were, with their ids and times');
SELECT test.ok(pg_total_relation_size('public.app_state_history') < (SELECT size / 3 FROM test.before),
  'and gives the space back');
SELECT test.ok((SELECT count(*) = 1 FROM public.app_full_backups WHERE summary = 'daily'),
  'the daily backups stay');

SELECT test.sign_in('owner@example.com');
SET ROLE authenticated;
INSERT INTO public.app_state_history (payload, summary) VALUES ('{}', '401');
SELECT test.ok(test.copies() = '50 from 352 to 401', 'new copies go on as before');
RESET ROLE;
