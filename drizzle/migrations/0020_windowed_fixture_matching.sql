-- 0020: windowed fixture matching in sync_darts_fixtures.
--
-- APPLY IN LOVABLE BEFORE PUBLISHING. Lovable does not run migration
-- files added via Git sync (the 0013/0018 lesson): paste this SQL into
-- More -> Database -> Manage -> SQL editor and Run, or ask the Lovable
-- AI in Build mode to apply migration 0020 and record it in the
-- Drizzle journal (next free idx is 20; 0019 was the last applied).
-- Until it is applied, the live RPC still matches by exact UTC date,
-- so the TypeScript pre-filter in the calendar import is the only
-- line of defence — CSV upload and Add a Match go straight to the
-- RPC and can still duplicate a fixture stored on another date.
--
-- The bug (found live 6 Dec 2026): the calendar import added 6
-- fixtures that were already there as API rows, because matching was
-- the UTC date + normalised player pair, and the tournament name
-- differed too. The API sync had staggered the 11 Dec evening
-- session at 45-minute intervals from 19:00, so 4 of the 6 API rows
-- landed on 12 Dec (05:30, 06:15, 13:00, 14:30) while the calendar
-- listed them on their real dates (11 Dec 19:00/19:25/19:50/20:15,
-- 12 Dec 12:55/13:20). Duplicated pairings: Cullen v Morris, Hopp
-- v Ritchie, Littler v Kist, de Graaf v Fidler, Menzies v Drayton,
-- Rydz v Baysal. API rows say "World Darts Championship", calendar
-- rows said "PDC World Darts Championship".
--
-- What changes, against the 0013/0018 version of the function (every
-- other protection is unchanged — starts_at_manual, archived /
-- finished / scored skips, the >1 match skip, manual fixtures may
-- correct a flagged row):
--    * pair matching is now a WINDOW, not one date: the same pairing
--      in the same tournament within 3 days either side is the same
--      fixture, whatever date either source stored it under;
--    * tournament names are normalised for matching ("PDC World
--      Darts Championship" = "World Darts Championship");
--    * external_event_id still wins and is checked first.
-- A genuine rematch of the same pair more than 3 days away, or in
-- another tournament, is still a different fixture. If the window
-- matches more than one row, the fixture is still skipped, so a real
-- second meeting can never silently overwrite the first.

-- The starts_at_manual flag already exists (migration 0018); keep this
-- idempotent guard so the file is safe to run on its own.
ALTER TABLE public.matches ADD COLUMN IF NOT EXISTS starts_at_manual boolean NOT NULL DEFAULT false;

-- Tournament name for matching only (never for display): lowercase,
-- collapse whitespace, drop a leading "pdc ".
CREATE OR REPLACE FUNCTION public.normalize_tournament_name(name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT regexp_replace(
    regexp_replace(lower(trim(coalesce(name, ''))), '[[:space:]]+', ' ', 'g'),
    '^pdc[[:space:]]+', ''
  );
$$;

CREATE OR REPLACE FUNCTION public.sync_darts_fixtures(p_fixtures jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  f jsonb;
  matches_ids uuid[];
  existing public.matches%ROWTYPE;
  start_at timestamptz;
  pair_a text;
  pair_b text;
  is_manual boolean;
  added integer := 0;
  changed integer := 0;
  unchanged integer := 0;
  skipped integer := 0;
BEGIN
  IF jsonb_typeof(p_fixtures) <> 'array' OR jsonb_array_length(p_fixtures) > 2000 THEN
    RAISE EXCEPTION 'Invalid fixture batch';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sync-darts-fixtures', 0));
  FOR f IN SELECT value FROM jsonb_array_elements(p_fixtures) LOOP
    start_at := (f->>'starts_at')::timestamptz;
    is_manual := coalesce((f->>'starts_at_manual')::boolean, false);
    pair_a := regexp_replace(lower(normalize(f->>'player_a', NFD)), '[^a-z0-9]', '', 'g');
    pair_b := regexp_replace(lower(normalize(f->>'player_b', NFD)), '[^a-z0-9]', '', 'g');
    -- Provider fixtures must be future-dated; manual fixtures may backfill past dates.
    IF start_at IS NULL OR (NOT is_manual AND start_at <= now()) OR coalesce(pair_a, '') = '' OR coalesce(pair_b, '') = '' OR pair_a = pair_b THEN
      skipped := skipped + 1;
      CONTINUE;
    END IF;
    SELECT array_agg(m.id) INTO matches_ids FROM public.matches m
    WHERE m.external_event_id = f->>'external_event_id';
    IF coalesce(cardinality(matches_ids), 0) = 0 THEN
      -- Windowed pair matching: the same pairing in the same
      -- (normalised) tournament within 3 days either side is the same
      -- fixture, whatever date either source stored it under. A
      -- staggered session can push a match past midnight, and the
      -- calendar can list it on its real date — an exact-date match
      -- misses that and inserts a duplicate.
      SELECT array_agg(m.id) INTO matches_ids FROM public.matches m
      WHERE m.starts_at >= start_at - interval '3 days'
        AND m.starts_at <= start_at + interval '3 days'
        AND normalize_tournament_name(m.tournament) = normalize_tournament_name(f->>'tournament')
        AND (
          (regexp_replace(lower(normalize(m.player_a, NFD)), '[^a-z0-9]', '', 'g') = pair_a AND regexp_replace(lower(normalize(m.player_b, NFD)), '[^a-z0-9]', '', 'g') = pair_b)
          OR
          (regexp_replace(lower(normalize(m.player_a, NFD)), '[^a-z0-9]', '', 'g') = pair_b AND regexp_replace(lower(normalize(m.player_b, NFD)), '[^a-z0-9]', '', 'g') = pair_a)
        );
    END IF;
    IF coalesce(cardinality(matches_ids), 0) > 1 THEN
      skipped := skipped + 1;
      CONTINUE;
    END IF;
    IF coalesce(cardinality(matches_ids), 0) = 1 THEN
      SELECT * INTO existing FROM public.matches WHERE id = matches_ids[1] FOR UPDATE;
      IF existing.archived OR existing.status <> 'upcoming' OR existing.score_a IS NOT NULL OR existing.score_b IS NOT NULL OR existing.starts_at <= now() THEN
        skipped := skipped + 1;
        CONTINUE;
      END IF;
      -- Do not relabel players: winner a/b and score orientation must remain valid.
      IF NOT (
        (regexp_replace(lower(normalize(existing.player_a, NFD)), '[^a-z0-9]', '', 'g') = pair_a AND regexp_replace(lower(normalize(existing.player_b, NFD)), '[^a-z0-9]', '', 'g') = pair_b)
        OR
        (regexp_replace(lower(normalize(existing.player_a, NFD)), '[^a-z0-9]', '', 'g') = pair_b AND regexp_replace(lower(normalize(existing.player_b, NFD)), '[^a-z0-9]', '', 'g') = pair_a)
      ) THEN
        skipped := skipped + 1;
        CONTINUE;
      END IF;
      -- A manually corrected start time is protected: a provider fixture
      -- must not re-time it. A manual fixture may correct it (that is
      -- how an admin fixes a time), and an identical time is unchanged.
      IF existing.starts_at_manual AND NOT is_manual THEN
        IF existing.starts_at IS DISTINCT FROM start_at THEN
          skipped := skipped + 1;
          CONTINUE;
        END IF;
        UPDATE public.matches SET external_event_id = coalesce(external_event_id, f->>'external_event_id') WHERE id = existing.id;
        unchanged := unchanged + 1;
        CONTINUE;
      END IF;
      UPDATE public.matches SET
        starts_at = start_at,
        external_event_id = coalesce(external_event_id, f->>'external_event_id'),
        starts_at_manual = existing.starts_at_manual OR is_manual,
        tournament = CASE WHEN is_manual THEN coalesce(f->>'tournament', existing.tournament) ELSE existing.tournament END,
        round = CASE WHEN is_manual THEN coalesce(f->>'round', existing.round) ELSE existing.round END,
        session = CASE WHEN is_manual THEN coalesce(f->>'session', existing.session) ELSE existing.session END,
        format = CASE WHEN is_manual THEN coalesce(f->>'format', existing.format) ELSE existing.format END,
        match_label = CASE WHEN is_manual THEN coalesce(f->>'match_label', existing.match_label) ELSE existing.match_label END
      WHERE id = existing.id;
      IF existing.starts_at IS DISTINCT FROM start_at THEN changed := changed + 1;
      ELSE unchanged := unchanged + 1;
      END IF;
    ELSE
      INSERT INTO public.matches(player_a, player_b, tournament, round, starts_at, format, country, session, match_label, external_event_id, starts_at_manual)
      VALUES (f->>'player_a', f->>'player_b', f->>'tournament', f->>'round', start_at, coalesce(f->>'format', 'legs'), f->>'country', f->>'session', f->>'match_label', f->>'external_event_id', is_manual);
      added := added + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('added', added, 'updated', changed, 'unchanged', unchanged, 'skipped', skipped);
END;
$$;
REVOKE ALL ON FUNCTION public.sync_darts_fixtures(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_darts_fixtures(jsonb) TO service_role;
