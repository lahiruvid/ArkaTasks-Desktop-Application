-- The owner's website for his phone: its logins, its checks and its alerts. Run by run.sh against
-- a throwaway database.
\set ON_ERROR_STOP on
\set QUIET on

INSERT INTO public.access_allowlist (email, role, employee_id, display_name) VALUES
  ('owner@example.com', 'admin', NULL, 'Owner'),
  ('anna@example.com', 'employee', 'e_anna', 'Anna')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- a clock that the tests set
CREATE TABLE test.clock (now TIMESTAMPTZ NOT NULL);
INSERT INTO test.clock VALUES (NOW());
CREATE OR REPLACE FUNCTION app_private.phone_now() RETURNS TIMESTAMPTZ
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT c.now FROM test.clock c $$;
-- The clock on a wall in Italy, for example '2027-01-05 08:00'.
CREATE FUNCTION test.at(p_time TIMESTAMP) RETURNS VOID LANGUAGE sql SECURITY DEFINER AS $$
  UPDATE test.clock SET now = p_time AT TIME ZONE 'Europe/Rome' $$;

-- ---------------------------------------------------------------- what the functions bring
CREATE FUNCTION test.token() RETURNS TEXT LANGUAGE sql AS $$ SELECT repeat('t', 40) $$;
UPDATE app_private.phone_worker SET token_sha256 = encode(sha256(convert_to(test.token(), 'UTF8')), 'hex');

-- A room that guests leave. p_time: the next guests come today. p_next: they come on that day.
CREATE FUNCTION test.room(p_id TEXT, p_time TEXT DEFAULT NULL, p_next TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE sql AS $$
  SELECT jsonb_build_object('id', p_id, 'name', 'Room ' || p_id, 'checkOut', '10:00',
    'checkIn', CASE WHEN p_time IS NOT NULL
      THEN jsonb_build_object('time', NULLIF(p_time, '?'), 'guests', 4) END,
    'next', CASE WHEN p_next IS NOT NULL THEN jsonb_build_object('date', p_next, 'guests', 2) END)
$$;
CREATE FUNCTION test.page(p_day TEXT, VARIADIC p_rooms JSONB[]) RETURNS JSONB LANGUAGE sql AS $$
  SELECT jsonb_build_object('day', p_day, 'rooms', to_jsonb(p_rooms)) $$;
CREATE FUNCTION test.login(p_hotel TEXT, p_username TEXT DEFAULT 'mario') RETURNS BIGINT
LANGUAGE sql SECURITY DEFINER AS $$
  SELECT id FROM app_private.phone_logins WHERE hotel_id = p_hotel AND username = p_username $$;

-- One check that read these pages, or that failed. Returns the messages for the phones.
CREATE FUNCTION test.check(p_hotel TEXT, p_problem TEXT, VARIADIC p_pages JSONB[]) RETURNS JSONB
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.phone_check_begin(test.token());
  PERFORM public.phone_check_save(test.token(), test.login(p_hotel), 'v1.' || p_hotel, 'v1.session',
    p_problem, p_problem || ' detail', COALESCE(to_jsonb(p_pages), '[]'::jsonb));
  RETURN public.phone_news_take(test.token());
END $$;
CREATE FUNCTION test.save(p_hotel TEXT, p_username TEXT, VARIADIC p_pages JSONB[]) RETURNS VOID
LANGUAGE sql AS $$
  SELECT public.phone_login_save(p_hotel, p_username, 'v1.' || p_hotel, 'v1.first', to_jsonb(p_pages)) $$;
CREATE FUNCTION test.places() RETURNS JSONB LANGUAGE sql AS $$
  SELECT COALESCE(jsonb_object_agg(p ->> 'name', p), '{}') FROM jsonb_array_elements(public.phone_day() -> 'places') p $$;
CREATE FUNCTION test.names_of(p_list JSONB) RETURNS TEXT LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(x ->> 'place', ',' ORDER BY x ->> 'place'), '') FROM jsonb_array_elements(p_list) x $$;

SELECT test.at('2027-01-05 08:00');

-- ---------------------------------------------------------------- who may do what
CREATE FUNCTION test.for_the_owner() RETURNS TEXT[] LANGUAGE sql AS $$ SELECT ARRAY[
  'SELECT public.phone_day()', 'SELECT public.phone_alert_seen(1)',
  $a$SELECT public.phone_subscribe('https://x', '', '')$a$,
  $a$SELECT public.phone_unsubscribe('https://x')$a$,
  $a$SELECT public.phone_login_save('demo-hotel', 'x', 'v1.x', 'v1.x', '[]')$a$,
  'SELECT public.phone_login_remove(1)'] $$;
CREATE FUNCTION test.for_the_check(p_token TEXT) RETURNS TEXT[] LANGUAGE sql AS $$ SELECT ARRAY[
  format('SELECT public.phone_check_begin(%L)', p_token),
  format($a$SELECT public.phone_check_save(%L, 1, '', NULL, NULL, NULL, '[]')$a$, p_token),
  format('SELECT public.phone_news_take(%L)', p_token),
  format($a$SELECT public.phone_news_done(%L, '{}', '{}', '{}')$a$, p_token)] $$;

SELECT set_config('request.jwt.claims', '', FALSE);
SET ROLE anon;
SELECT test.fails(call, '42501', 'a stranger: ' || call)
FROM unnest(test.for_the_owner() || test.for_the_check('') || test.for_the_check(repeat('x', 40))) call;
SELECT test.fails(call, '42501', 'no token') FROM unnest(test.for_the_check(NULL)) call;
RESET ROLE;

SELECT test.sign_in('anna@example.com');
SET ROLE authenticated;
SELECT test.fails(call, '42501', 'an employee: ' || call) FROM unnest(test.for_the_owner()) call;
RESET ROLE;

SELECT test.sign_in('owner@example.com');
SET ROLE authenticated;
SELECT test.fails(call, '42501', 'even the owner cannot make a check') FROM unnest(test.for_the_check(test.token())) call;
SELECT test.fails('SELECT * FROM app_private.' || t, '42501', 'not even the owner reads ' || t)
FROM unnest(ARRAY['phone_logins', 'phone_pages', 'phone_alerts', 'phone_subscriptions', 'phone_worker']) t;
RESET ROLE;
SELECT test.ok((SELECT count(*) = 5 AND bool_and(relrowsecurity) FROM pg_class
  WHERE relkind = 'r' AND relnamespace = 'app_private'::regnamespace AND relname LIKE 'phone_%'),
  'row security is on for all of them');

-- ---------------------------------------------------------------- the working day
SELECT test.save('demo-hotel', 'mario', test.page('2027-01-05', test.room('1'), test.room('2', '15:00')));
CREATE FUNCTION test.days_at(p_time TIMESTAMP) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.at(p_time);
  RETURN public.phone_check_begin(test.token()) ->> 'days';
END $$;
SELECT test.ok(test.days_at('2027-01-05 07:59') IS NULL, 'no check before 8:00');
SELECT test.ok(test.days_at('2027-01-05 08:00') = '["2027-01-05"]', 'the first one at 8:00');
SELECT test.ok(test.days_at('2027-01-05 08:09') IS NULL, 'whoever calls, not two at a time');
SELECT test.ok(test.days_at('2027-01-05 08:15') = '["2027-01-05"]', 'the next one after 15 minutes');
SELECT test.ok(test.days_at('2027-01-05 17:00') = '["2027-01-05", "2027-01-06"]', 'in the evening also tomorrow');
SELECT test.ok(test.days_at('2027-01-05 19:00') IS NOT NULL, 'the last one at 19:00');
SELECT test.ok(test.days_at('2027-01-05 19:15') IS NULL, 'and none after it');
SELECT test.ok(test.days_at('2027-07-05 08:00') = '["2027-07-05"]', 'summer time');
-- Back to the winter.
UPDATE app_private.phone_worker SET started_at = NULL;
SELECT test.at('2027-01-05 09:00');
SELECT test.ok(public.phone_check_begin(test.token()) -> 'logins' -> 0 @> '{"hotelId": "demo-hotel",
  "username": "mario", "password": "v1.demo-hotel", "session": "v1.first"}', 'the check gets the encrypted login');

-- ---------------------------------------------------------------- when there is an alert
SELECT public.phone_subscribe('https://push.example.test/1', repeat('k', 87), repeat('a', 22));
CREATE FUNCTION test.new_at(p_time TIMESTAMP, VARIADIC p_pages JSONB[]) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.at(p_time);
  RETURN test.names_of(test.check('demo-hotel', NULL, VARIADIC p_pages) -> 'alerts');
END $$;
CREATE FUNCTION test.done() RETURNS VOID LANGUAGE sql AS $$
  SELECT public.phone_news_done(test.token(),
    ARRAY(SELECT (a ->> 'id')::bigint FROM jsonb_array_elements(public.phone_news_take(test.token()) -> 'alerts') a),
    '{}', '{}') $$;

SELECT test.ok(test.new_at('2027-01-05 09:15', test.page('2027-01-05', test.room('1'), test.room('2', '15:00'))) = '',
  'what was there from the start is not new');
SELECT test.ok(test.new_at('2027-01-05 09:30', test.page('2027-01-05', test.room('1', '16:00'), test.room('2', '15:00'))) = 'Room 1',
  'a check-in is added for a place with a check-out');
SELECT test.ok((test.places() -> 'Room 1' ->> 'alertId') IS NOT NULL AND test.places() -> 'Room 2' -> 'alertId' = 'null',
  'only this one is red on the page');
SELECT test.ok(test.new_at('2027-01-05 09:45', test.page('2027-01-05', test.room('1', '16:00'), test.room('2', '15:00'))) = 'Room 1',
  'it did not arrive at a phone, so it is sent again');
SELECT test.done();
SELECT test.ok(test.new_at('2027-01-05 10:00', test.page('2027-01-05', test.room('1', '17:00'), test.room('2', '15:00'))) = '',
  'after that not any more, also when the time changes');
SELECT test.ok((test.places() -> 'Room 1' ->> 'alertId') IS NOT NULL, 'it stays red until the owner presses OK');
SELECT public.phone_alert_seen((test.places() -> 'Room 1' ->> 'alertId')::bigint);
SELECT test.ok(test.places() -> 'Room 1' -> 'alertId' = 'null', 'he pressed OK');
SELECT test.ok(test.new_at('2027-01-05 10:15', test.page('2027-01-05', test.room('1', '17:00'), test.room('2', '15:00'), test.room('3', '?'))) = 'Room 3',
  'a new check-out and check-in for the same place');
SELECT test.ok(public.phone_news_take(test.token()) -> 'alerts' -> 0 -> 'time' = 'null', 'without a time');
SELECT test.done();
SELECT test.ok(test.new_at('2027-01-05 10:30', test.page('2027-01-05', test.room('1'), test.room('2', '15:00'), test.room('3', '?'))) = '',
  'a check-in is cancelled');
SELECT test.ok(test.new_at('2027-01-05 10:45', test.page('2027-01-05', test.room('1', '18:00'), test.room('2', '15:00'), test.room('3', '?'))) = 'Room 1',
  'and another one is added: new again');
SELECT test.done();
SELECT test.ok(test.new_at('2027-01-05 11:00', test.page('2027-01-05', test.room('2', '15:00'), test.room('3', '?'))) = ''
  AND NOT test.places() ? 'Room 1', 'nobody leaves the place today any more: not on the page');

-- ---------------------------------------------------------------- the night
SELECT test.ok(test.new_at('2027-01-05 17:00', test.page('2027-01-05', test.room('2', '15:00')),
  test.page('2027-01-06', test.room('4'), test.room('5', '15:00'))) = '', 'the page of tomorrow makes no alerts');
SELECT test.ok(test.new_at('2027-01-05 18:45', test.page('2027-01-05', test.room('2', '15:00')),
  test.page('2027-01-06', test.room('4'), test.room('5', '15:00'), test.room('6', '15:00'))) = '', 'not in the evening either');
SELECT test.ok(NOT test.places() ? 'Room 5', 'and it is not on the page yet');
SELECT test.at('2027-01-06 00:10');
SELECT test.ok(test.places() ? 'Room 5' AND NOT test.places() ? 'Room 2', 'after midnight it is');
SELECT test.ok(test.new_at('2027-01-06 08:00', test.page('2027-01-06', test.room('4', '14:00'), test.room('5', '15:00'), test.room('6', '15:00'))) = 'Room 4',
  'a check-in that was added in the night: at 8:00');
SELECT test.ok((SELECT count(*) = 0 FROM app_private.phone_pages WHERE day < '2027-01-06'), 'old pages are gone');
SELECT test.done();
SELECT test.ok(test.new_at('2027-01-08 08:00', test.page('2027-01-08', test.room('7', '14:00'))) = '',
  'the first page after some days without checks makes no alerts');
SELECT test.ok(test.new_at('2027-01-08 08:15', test.page('2027-01-07', test.room('8', '14:00'))) = ''
  AND test.places() ? 'Room 7', 'a page of another day changes nothing');
SELECT test.ok(test.new_at('2027-01-20 08:00', '{"day": "2027-01-20", "rooms": []}') = '', 'a day without check-outs is a good page');
SELECT test.ok((SELECT count(*) = 0 FROM app_private.phone_alerts), 'old alerts are gone');

-- ---------------------------------------------------------------- two logins for one hotel
SELECT test.save('demo-hotel', 'luigi', test.page('2027-01-20', test.room('9')));
SELECT test.new_at('2027-01-20 08:15', test.page('2027-01-20', test.room('9')));
SELECT test.ok(test.new_at('2027-01-20 08:30', test.page('2027-01-20', test.room('9', '12:00'))) = 'Room 9', 'the first one sees it');
SELECT test.save('demo-hotel', 'luigi', test.page('2027-01-20', test.room('9', '12:00')));
SELECT test.ok((SELECT count(*) = 1 FROM app_private.phone_alerts), 'the second one makes no second alert');
SELECT test.ok(jsonb_array_length(public.phone_day() -> 'places') = 1, 'and the place is there once');
SELECT test.new_at('2027-01-20 08:45', test.page('2027-01-20', test.room('9')));
SELECT test.ok((SELECT count(*) = 1 FROM app_private.phone_alerts), 'the other login still sees the check-in');
SELECT public.phone_login_remove(test.login('demo-hotel', 'luigi'));
SELECT test.ok((SELECT count(*) = 1 FROM app_private.phone_logins) AND (SELECT count(*) = 1 FROM app_private.phone_pages),
  'a removed login takes its pages with it');

-- ---------------------------------------------------------------- a login that does not work
CREATE FUNCTION test.told_at(p_time TIMESTAMP, p_problem TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE news JSONB;
BEGIN
  PERFORM test.at(p_time);
  news := test.check('demo-hotel', p_problem, VARIADIC ARRAY[]::JSONB[]) -> 'logins';
  PERFORM public.phone_news_done(test.token(), '{}',
    ARRAY(SELECT (l ->> 'id')::bigint FROM jsonb_array_elements(news) l), '{}');
  RETURN news;
END $$;
CREATE FUNCTION test.is_tried() RETURNS BOOLEAN LANGUAGE sql AS $$
  SELECT jsonb_array_length(public.phone_check_begin(test.token()) -> 'logins') = 1 $$;

SELECT test.ok(test.told_at('2027-01-20 09:00', 'login') = '[]', 'one wrong login can be a mistake of Krossbooking');
SELECT test.ok(test.told_at('2027-01-20 09:15', 'login') -> 0 @> '{"problem": "login", "hotel": "demo-hotel", "since": "09:00"}',
  'the second one is told');
SELECT test.at('2027-01-20 09:30');
SELECT test.ok(NOT test.is_tried(), 'and there is no third one: Krossbooking could lock the account');
SELECT test.ok(public.phone_news_take(test.token()) -> 'logins' = '[]', 'the owner knows it now');
SELECT test.ok(public.phone_day() -> 'logins' -> 0 @> '{"problem": "login", "isStopped": true, "detail": "login detail"}',
  'the website shows it');
SELECT test.at('2027-01-21 08:00');
SELECT test.ok(NOT test.is_tried() AND jsonb_array_length(public.phone_news_take(test.token()) -> 'logins') = 1,
  'the next morning it is told again');
SELECT public.phone_login_save('demo-hotel', 'mario', 'v1.new', 'v1.new', jsonb_build_array(test.page('2027-01-21', test.room('1'))));
SELECT test.ok(public.phone_day() -> 'logins' -> 0 @> '{"problem": null, "detail": null, "isStopped": false}', 'a new password: all is well');
SELECT test.at('2027-01-21 08:15');
SELECT test.ok(test.is_tried(), 'and it is checked again');
SELECT public.phone_check_save(test.token(), test.login('demo-hotel'), 'v1.old', NULL, 'login', NULL, '[]');
SELECT test.ok(public.phone_day() -> 'logins' -> 0 -> 'problem' = 'null', 'a late result about the old password does not count');

SELECT test.save('demo-hotel', 'mario', test.page('2027-01-21', test.room('1')));
SELECT test.ok(test.told_at('2027-01-21 08:30', 'refused') = '[]'
  AND test.told_at('2027-01-21 08:45', 'refused') -> 0 ->> 'problem' = 'refused', 'it wants a code or a new password: told');
SELECT test.at('2027-01-21 08:56');
SELECT test.ok(NOT test.is_tried(), 'and not tried again until the owner was there');

SELECT test.save('demo-hotel', 'mario', test.page('2027-01-21', test.room('1')));
SELECT test.ok(test.told_at('2027-01-21 09:00', 'no-answer') = '[]'
  AND test.told_at('2027-01-21 09:15', 'changed') = '[]' AND test.told_at('2027-01-21 09:30', 'no-answer') = '[]',
  'other problems often go away by themselves');
SELECT test.ok(test.places() ? 'Room 1', 'the last page stays');
SELECT test.ok(test.told_at('2027-01-21 09:45', 'no-answer') -> 0 @> '{"problem": "no-answer", "since": "09:00"}', 'after 45 minutes they are told');
SELECT test.ok(test.told_at('2027-01-21 10:00', 'changed') = '[]', 'once');
SELECT test.at('2027-01-21 10:15');
SELECT test.ok(test.is_tried(), 'and the checks go on');
SELECT test.ok(test.new_at('2027-01-21 10:30', test.page('2027-01-21', test.room('1', '13:00'))) = 'Room 1',
  'the first good page after them finds what was added in the meantime');
SELECT test.ok(public.phone_day() -> 'logins' -> 0 @> '{"problem": null, "since": null}', 'and the problem is over');

SELECT test.told_at('2027-01-21 11:00', 'blocked');
SELECT test.ok(test.told_at('2027-01-21 11:15', 'blocked') -> 0 ->> 'problem' = 'blocked', 'Krossbooking refuses the server');
SELECT test.at('2027-01-21 11:30');
SELECT test.ok(NOT test.is_tried(), 'nothing tries to get around that');
SELECT test.at('2027-01-22 08:00');
SELECT test.ok(test.is_tried(), 'one polite question the next morning');

-- ---------------------------------------------------------------- with the owner's own places
SELECT test.at('2027-01-22 12:00');
UPDATE public.app_state SET payload = jsonb_build_object(
  'krossbooking_hotels', '{"demo-hotel": {"name": "Hotel Demo", "updated_at": "x"}}'::jsonb,
  'employees', '[{"id": "e_anna", "name": "Anna Example", "color_code": "#0d9488"}]'::jsonb,
  'properties', '[
    {"id": "p_1", "name": "Casa Uno", "single_beds": 1, "double_beds": 2, "external_hotel": "demo-hotel", "external_room_id": "1"},
    {"id": "p_2", "name": "Casa Due", "external_hotel": "other-hotel", "external_room_id": "2"},
    {"id": "p_3", "name": "Not mine any more", "archived": true, "external_hotel": "demo-hotel", "external_room_id": "3"},
    {"id": "p_4", "name": "Copy", "archived": true, "merged_into": "p_5", "external_hotel": "demo-hotel", "external_room_id": "4"},
    {"id": "p_5", "name": "Kept", "single_beds": 3},
    {"id": "p_6", "name": "Cleaned", "external_hotel": "demo-hotel", "external_room_id": "6"},
    {"id": "p_7", "name": "Own place"}]'::jsonb,
  'jobs', (SELECT jsonb_agg(j || '{"date": "2027-01-22"}') FROM jsonb_array_elements('[
    {"id": "j_1", "property_id": "p_1", "place_name": "Casa Uno", "status": "pending", "single_beds": 0, "double_beds": 1,
      "job_assignments": [{"employee_id": "e_anna", "employee_name": "Old name"}, {"employee_id": "e_gone", "employee_name": "Gone"}],
      "krossbooking": {"hotel_id": "demo-hotel", "listed_on": ["2027-01-22"], "check_in_date": "2027-01-24", "check_in_time": "16:00"}},
    {"id": "j_2", "property_id": "p_2", "place_name": "Casa Due", "status": "pending", "job_assignments": [],
      "krossbooking": {"hotel_id": "other-hotel", "listed_on": ["2027-01-22"], "check_out": "09:00", "check_in_date": "2027-01-22", "check_in_time": "14:00", "guests": 3}},
    {"id": "j_6", "property_id": "p_6", "place_name": "Cleaned", "status": "completed", "job_assignments": []},
    {"id": "j_7", "property_id": "p_7", "place_name": "Own place", "status": "pending", "job_assignments": [{"employee_id": "e_anna"}]},
    {"id": "j_8", "property_id": "p_8", "place_name": "Cancelled", "status": "cancelled", "job_assignments": [{"employee_id": "e_anna"}]},
    {"id": "j_9", "property_id": "p_9", "place_name": "No cleaner", "status": "pending", "job_assignments": []}]'::jsonb) j)
  || '[{"id": "j_0", "property_id": "p_7", "place_name": "Yesterday", "date": "2027-01-21", "job_assignments": [{"employee_id": "e_anna"}]}]'::jsonb)
WHERE id = 'main';
SELECT test.save('demo-hotel', 'mario', test.page('2027-01-22',
  test.room('1', NULL, '2027-01-24'), test.room('3'), test.room('4'), test.room('6'), test.room('99', NULL, '2027-01-23')));
SELECT test.ok((SELECT string_agg(p, ', ' ORDER BY p) FROM jsonb_object_keys(test.places()) p)
  = 'Casa Due, Casa Uno, Cleaned, Kept, Own place, Room 99', 'the places of today');
SELECT test.ok(test.places() -> 'Casa Uno' @> '{"singleBeds": 0, "doubleBeds": 1, "isCleaned": false, "isKrossbooking": true,
  "checkOut": "10:00", "checkInDate": "2027-01-24", "checkInTime": "16:00", "guests": 2,
  "cleaners": [{"name": "Anna Example", "color": "#0d9488"}, {"name": "Gone", "color": null}]}', 'Krossbooking and the owner together');
SELECT test.ok(test.places() -> 'Kept' @> '{"singleBeds": 3, "cleaners": [], "checkInDate": null}', 'a merged place without a job of today');
SELECT test.ok(test.places() -> 'Room 99' @> '{"singleBeds": 0, "doubleBeds": 0, "checkInDate": "2027-01-23", "checkInTime": null}',
  'a room that the computer does not know yet');
SELECT test.ok(test.places() -> 'Casa Due' @> '{"isKrossbooking": true, "checkOut": "09:00", "checkInTime": "14:00", "guests": 3}',
  'a hotel without a login here: what the computer knows');
SELECT test.ok(test.places() -> 'Own place' @> '{"isKrossbooking": false, "checkOut": null}', 'an own place with a cleaner');
SELECT test.ok(public.phone_day() -> 'logins' -> 0 ->> 'hotel' = 'Hotel Demo', 'the name that the owner gave the hotel');

SELECT test.ok(test.new_at('2027-01-22 12:15', test.page('2027-01-22', test.room('1', '15:00'), test.room('3', '15:00'),
  test.room('4', '15:30'), test.room('6', '15:00'))) = 'Casa Uno,Kept',
  'alerts have the owner''s names. None for an archived or a cleaned place');
SELECT test.ok((public.phone_news_take(test.token()) ->> 'unseen')::int = 2, 'the number on the icon');
SELECT test.ok(test.places() -> 'Casa Uno' @> '{"checkInDate": "2027-01-22", "checkInTime": "15:00", "guests": 4}', 'the check-in of today comes first');
SELECT test.new_at('2027-01-22 12:30', test.page('2027-01-22', test.room('4', '15:30')));
SELECT test.ok(test.places() -> 'Casa Uno' @> '{"isKrossbooking": false, "checkOut": null}',
  'nobody leaves it any more, but a cleaner is planned: it stays, without times');

-- ---------------------------------------------------------------- the phones
SELECT test.fails($$SELECT public.phone_subscribe('http://push.example.test', repeat('k', 87), repeat('a', 22))$$, '23514', 'only https');
SELECT public.phone_subscribe('https://push.example.test/1', repeat('n', 87), repeat('a', 22));
SELECT test.ok((SELECT count(*) = 1 AND bool_and(s.p256dh LIKE 'n%') FROM app_private.phone_subscriptions s), 'one phone, its newest key');
SELECT public.phone_news_done(test.token(), '{}', '{}', '{https://push.example.test/1}');
SELECT test.ok((SELECT count(*) = 0 FROM app_private.phone_subscriptions), 'a phone that is gone');
SELECT public.phone_subscribe('https://push.example.test/2', repeat('k', 87), repeat('a', 22));
SELECT test.ok(jsonb_array_length(public.phone_news_take(test.token()) -> 'phones') = 1, 'a new phone gets what waits');
SELECT public.phone_unsubscribe('https://push.example.test/2');
SELECT test.ok((SELECT count(*) = 0 FROM app_private.phone_subscriptions), 'alerts off');

-- ---------------------------------------------------------------- what does not get in
SELECT test.fails(format('SELECT public.phone_login_save(%L, %L, %L, NULL, %L)', hotel, 'x', password, '[]'), '23514', what)
FROM (VALUES ('evil.example.com', 'v1.x', 'no other website'), ('a/b', 'v1.x', 'no path'),
  ('demo-hotel', 'plain text', 'no password that is not encrypted')) v(hotel, password, what);
