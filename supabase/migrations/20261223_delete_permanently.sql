-- =============================================================================
-- ArkaTasks 1.0.3: "Delete permanently" for archived places and employees.
-- Run it once in Supabase -> SQL Editor, before 1.0.3 is released. Safe to re-run.
-- New databases get the same from schema.sql.
--
-- Adds one table in app_private, one trigger on app_state and one function for admins.
-- Changes no policy (RLS) and no existing row. Versions 1.0.1 and 1.0.2 keep working.
--
-- To undo it:
--   DROP TRIGGER IF EXISTS app_state_keep_deleted_trg ON public.app_state;
--   DROP FUNCTION IF EXISTS public.delete_permanently(TEXT, TEXT);
-- =============================================================================
BEGIN;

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

COMMIT;
