-- =============================================================================
-- ArkaTasks 1.0.7: only the newest 50 copies of the data stay in app_state_history.
-- Run it once in Supabase -> SQL Editor. Safe to re-run. The app works with and without it.
-- New databases get the same from schema.sql.
--
-- Every change of the owner adds a copy of all data, and nothing ever took one away. One of
-- them grows with the number of cleanings, so the free 500 MB would be full one day, and
-- then Supabase can stop the project. The daily backups (app_full_backups) are not touched.
--
-- Adds one function and one trigger, and deletes the copies that are older than the newest
-- 50. Changes no policy (RLS) and nothing else in the database.
--
-- To undo it:
--   DROP TRIGGER IF EXISTS app_state_history_keep_newest_trg ON public.app_state_history;
-- =============================================================================
BEGIN;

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

COMMIT;
