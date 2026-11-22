CREATE OR REPLACE FUNCTION public.merge_placeholder_fixture()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  target uuid;
  norm_round text;
BEGIN
  IF NEW.player_a ~* '^winner' OR NEW.player_b ~* '^winner' THEN
    RETURN NEW;
  END IF;
  norm_round := regexp_replace(regexp_replace(lower(coalesce(NEW.round, '')), '[^a-z]', '', 'g'), 's$', '');
  IF norm_round = '' THEN RETURN NEW; END IF;
  SELECT m.id INTO target FROM public.matches m
  WHERE (m.player_a ~* '^winner' OR m.player_b ~* '^winner')
    AND m.archived = false AND m.status = 'upcoming' AND m.score_a IS NULL
    AND m.tournament IS NOT DISTINCT FROM NEW.tournament
    AND (m.starts_at AT TIME ZONE 'UTC')::date = (NEW.starts_at AT TIME ZONE 'UTC')::date
    AND regexp_replace(regexp_replace(lower(coalesce(m.round, '')), '[^a-z]', '', 'g'), 's$', '') = norm_round
  ORDER BY abs(extract(epoch FROM m.starts_at - NEW.starts_at))
  LIMIT 1;
  IF target IS NULL THEN RETURN NEW; END IF;
  UPDATE public.matches SET player_a = NEW.player_a, player_b = NEW.player_b,
    starts_at = NEW.starts_at, external_event_id = coalesce(NEW.external_event_id, external_event_id)
  WHERE id = target;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS merge_placeholder_fixture ON public.matches;
CREATE TRIGGER merge_placeholder_fixture BEFORE INSERT ON public.matches
FOR EACH ROW EXECUTE FUNCTION public.merge_placeholder_fixture();