-- 0021: name-variant fixture matching in sync_darts_fixtures.
--
-- APPLY IN LOVABLE BEFORE PUBLISHING. Lovable does not run migration
-- files added via Git sync (the 0013/0018 lesson): paste this SQL into
-- More -> Database -> Manage -> SQL editor and Run, or ask the Lovable
-- AI in Build mode to apply migration 0021 and record it in the
-- Drizzle journal (next free idx is 21; 0020 was the last applied).
-- Until it is applied, the live RPC still matches players by exact
-- name, so the TypeScript pre-filter in the calendar import is the
-- only line of defence — CSV upload and Add a Match go straight to
-- the RPC and can still duplicate a fixture whose names are spelled
-- differently (e.g. "Fred" vs "Frederick").
--
-- The bug (found live 7 Dec 2026): the calendar import added
-- "Gian van Veen vs Fred Krueger" (13 Dec 19:50) although the API
-- row "Gian van Veen vs Frederick Krueger" (12 Dec 02:30,
-- datasportsapi:1726650) was already there. The 0020 windowed match
-- compared names as written, and "Fred" != "Frederick", so it
-- missed. The duplicate was cleaned live (calendar row deleted, API
-- row corrected to 13 Dec 19:50, manual-protected); this migration
-- stops the next one.
--
-- What changes, against the 0020 version of the function (every
-- other protection is unchanged — starts_at_manual, archived /
-- finished / scored skips, the >1 match skip, manual fixtures may
-- correct a flagged row):
--    * player matching is now players_match(): same surname, and
--      the first names agree — equal, or one a prefix of the other,
--      so a short form ("Fred"), a full name ("Frederick") and a
--      bare initial ("F.") count as the same player. Surnames keep
--      their particles ("van Veen", "de Graaf", "van den Bergh")
--      and accents are stripped ("Östlund" = "Ostlund").
--    * deliberately NOT surname + first initial alone: that would
--      merge two genuinely different players who share both
--      (Michael Smith vs Matthew Smith are both "Smith, M").
--      "Fred" is a prefix of "Frederick", but "Michael" is not a
--      prefix of "Matthew", so the short-form case matches and the
--      different-person case does not. A diminutive that is not a
--      prefix ("Mike" vs "Michael", "Dave" vs "David") still misses.
--    * the "do not relabel players" guard uses the same
--      players_match(), so a variant spelling no longer makes the
--      RPC skip a fixture it has already matched.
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

-- Player name tokens for matching only (never for display). Two
-- passes: first strip the combining marks that NFD decomposition
-- leaves behind (U+0300–U+036F, so "Östlund" becomes "ostlund",
-- not "o stlund"), then split on anything that is not a letter or
-- digit. "Krueger, Fred" (surname-first, as some feeds print it)
-- is reordered to "Fred Krueger" first.
CREATE OR REPLACE FUNCTION public.player_name_tokens(name text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT string_to_array(
    btrim(regexp_replace(
      regexp_replace(lower(normalize(
        CASE WHEN position(',' in coalesce(name, '')) > 0
          THEN split_part(name, ',', 2) || ' ' || split_part(name, ',', 1)
          ELSE coalesce(name, '') END, NFD)),
        '[' || chr(768) || '-' || chr(879) || ']', '', 'g'),
      '[^a-z0-9]+', ' ', 'g'), ' '),
    ' ')
$$;

-- Surname particles: words that belong to the surname, not the first
-- name — "Gian van Veen" is van Veen, not Veen; "Jeffrey de Graaf"
-- is de Graaf. The Dutch/Flemish/French particles in PDC names.
CREATE OR REPLACE FUNCTION public.player_surname_key(name text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  toks text[] := public.player_name_tokens(name);
  n int := coalesce(cardinality(toks), 0);
  surname text;
  i int;
BEGIN
  IF n = 0 THEN RETURN ''; END IF;
  -- A trailing single letter is a first initial ("Krueger F."),
  -- not the surname — ignore it here (player_first_name reads it).
  IF n >= 2 AND length(toks[n]) = 1 THEN n := n - 1; END IF;
  surname := toks[n];
  i := n - 1;
  WHILE i >= 1 AND toks[i] = ANY (ARRAY['van','der','de','den','ten','ter','le','du','di','dos','das','op','het']) LOOP
    surname := toks[i] || surname;
    i := i - 1;
  END LOOP;
  RETURN surname;
END;
$$;

-- First name for matching: the first token, unless the name is a
-- surname on its own ("van Veen", "de Graaf" — the first token is a
-- particle, so there is no first name), or a trailing initial
-- ("Krueger F." — the last token is one letter, so it is the first
-- initial and the rest is the surname).
CREATE OR REPLACE FUNCTION public.player_first_name(name text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  toks text[] := public.player_name_tokens(name);
  n int := coalesce(cardinality(toks), 0);
BEGIN
  IF n <= 1 THEN RETURN ''; END IF;
  IF n >= 2 AND length(toks[n]) = 1 THEN RETURN toks[n]; END IF;
  IF n = 2 AND toks[1] = ANY (ARRAY['van','der','de','den','ten','ter','le','du','di','dos','das','op','het']) THEN RETURN ''; END IF;
  RETURN toks[1];
END;
$$;

-- Do two spellings name the same player? Same surname, and the
-- first names agree — equal, or one a prefix of the other ("Fred"
-- vs "Frederick", "F." vs "Frederick"). A missing first name on
-- either side matches on the surname alone. Two different players
-- who share a surname and first initial ("Michael Smith" vs
-- "Matthew Smith") do NOT match: neither first name is a prefix
-- of the other.
CREATE OR REPLACE FUNCTION public.players_match(a text, b text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  sa text := public.player_surname_key(a);
  sb text := public.player_surname_key(b);
  fa text := public.player_first_name(a);
  fb text := public.player_first_name(b);
BEGIN
  IF sa = '' OR sb = '' OR sa <> sb THEN RETURN false; END IF;
  IF fa = '' OR fb = '' THEN RETURN true; END IF;
  IF fa = fb THEN RETURN true; END IF;
  IF starts_with(fb, fa) OR starts_with(fa, fb) THEN RETURN true; END IF;
  RETURN false;
END;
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
      -- misses that and inserts a duplicate. Names are compared with
      -- players_match(), not exactly: the calendar may say "Fred
      -- Krueger" where the API says "Frederick Krueger" (7 Dec 2026),
      -- and that is the same player.
      SELECT array_agg(m.id) INTO matches_ids FROM public.matches m
      WHERE m.starts_at >= start_at - interval '3 days'
        AND m.starts_at <= start_at + interval '3 days'
        AND normalize_tournament_name(m.tournament) = normalize_tournament_name(f->>'tournament')
        AND (
          (public.players_match(m.player_a, f->>'player_a') AND public.players_match(m.player_b, f->>'player_b'))
          OR
          (public.players_match(m.player_a, f->>'player_b') AND public.players_match(m.player_b, f->>'player_a'))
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
      -- (players_match, not exact names: a variant spelling such as
      -- "Fred Krueger" for "Frederick Krueger" must not make the RPC
      -- skip a fixture it has already matched.)
      IF NOT (
        (public.players_match(existing.player_a, f->>'player_a') AND public.players_match(existing.player_b, f->>'player_b'))
        OR
        (public.players_match(existing.player_a, f->>'player_b') AND public.players_match(existing.player_b, f->>'player_a'))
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
