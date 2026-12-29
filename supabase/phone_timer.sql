-- =============================================================================
-- ArkaTasks: the timer behind the alerts of the phone page. Wakes the function `phone-check`
-- every 15 minutes from 8:00 to 19:00 in Italy.
-- phone/setup.mjs fills in the address and puts this after migrations/20261230_phone_page.sql.
-- Safe to re-run: a job with the same name is replaced.
--
-- To stop it:
--   SELECT cron.unschedule('arkatasks-phone-check');
--   SELECT cron.unschedule('arkatasks-phone-clean-up');
--   DROP FUNCTION IF EXISTS app_private.phone_timer(TEXT);
-- =============================================================================
-- As Supabase's documentation has it.
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
GRANT USAGE ON SCHEMA cron TO postgres;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- The call has no secret: the function asks the database whether a check is due.
CREATE OR REPLACE FUNCTION app_private.phone_timer(p_url TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF app_private.phone_is_check_time() AND EXISTS (SELECT 1 FROM app_private.phone_logins) THEN
    -- Always from the same place in the EU. The function may take up to 150 seconds.
    PERFORM net.http_post(url := p_url, body := '{}'::jsonb,
      headers := '{"Content-Type": "application/json", "x-region": "eu-central-1"}'::jsonb,
      timeout_milliseconds := 145000);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION app_private.phone_timer(TEXT) FROM PUBLIC, anon, authenticated;

-- The clock of pg_cron is UTC: 6 to 18 there has 8 to 19 in Italy, in summer and in winter.
SELECT cron.schedule('arkatasks-phone-check', '*/15 6-18 * * *',
  $$SELECT app_private.phone_timer('__FUNCTION_URL__')$$);
-- pg_cron writes down every run and never forgets one.
SELECT cron.schedule('arkatasks-phone-clean-up', '30 2 * * *',
  $$DELETE FROM cron.job_run_details WHERE end_time < NOW() - INTERVAL '7 days'
    AND jobid IN (SELECT jobid FROM cron.job WHERE jobname LIKE 'arkatasks-phone-%')$$);
