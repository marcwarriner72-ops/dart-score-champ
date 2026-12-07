-- Run with the privileged database query tool; every test row is rolled back.
BEGIN;
DO $$
DECLARE
  fixture_id uuid;
  pick_id uuid;
  test_user uuid;
  counts jsonb;
  start_at timestamptz := '2099-11-21T19:15:00Z';
BEGIN
  SELECT id INTO test_user FROM public.profiles LIMIT 1;
  IF test_user IS NULL THEN RAISE EXCEPTION 'A profile is required for prediction preservation testing'; END IF;
  INSERT INTO public.matches(player_a, player_b, tournament, starts_at)
  VALUES ('Fixture Sync Test Alpha', 'Fixture Sync Test Beta', 'Sync Test', start_at)
  RETURNING id INTO fixture_id;
  INSERT INTO public.predictions(match_id, user_id, predicted_winner, score_a, score_b, guess_180s)
  VALUES (fixture_id, test_user, 'a', 5, 3, 10) RETURNING id INTO pick_id;

  -- Same date and players, reversed API sides and changed start time: update, not insert.
  -- The sync call uses the SAME tournament ('Sync Test') as the stored fixture:
  -- migration 0021 only matches within the same normalised tournament, so a
  -- different tournament name ('Provider Rename') would correctly be a new
  -- fixture, not an update, and this check would fail with added:1.
  counts := public.sync_darts_fixtures(jsonb_build_array(jsonb_build_object(
    'player_a', 'Fixture Sync Test Beta', 'player_b', 'Fixture Sync Test Alpha',
    'tournament', 'Sync Test', 'starts_at', '2099-11-21T21:00:00Z',
    'external_event_id', 'fixture-sync-test:alpha-beta')));
  IF counts->>'added' <> '0' OR counts->>'updated' <> '1' THEN RAISE EXCEPTION 'Date/player duplicate check failed: %', counts; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.matches WHERE id = fixture_id AND player_a = 'Fixture Sync Test Alpha' AND player_b = 'Fixture Sync Test Beta' AND tournament = 'Sync Test' AND starts_at = '2099-11-21T21:00:00Z') THEN
    RAISE EXCEPTION 'Existing fixture identity and sides must be preserved';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.predictions WHERE id = pick_id AND match_id = fixture_id AND predicted_winner = 'a' AND score_a = 5 AND score_b = 3 AND guess_180s = 10) THEN
    RAISE EXCEPTION 'Saved prediction was overwritten';
  END IF;
  -- A provider reference follows a reschedule to another UTC date without duplication.
  counts := public.sync_darts_fixtures(jsonb_build_array(jsonb_build_object(
    'player_a', 'Fixture Sync Test Alpha', 'player_b', 'Fixture Sync Test Beta',
    'starts_at', '2099-11-22T19:00:00Z', 'external_event_id', 'fixture-sync-test:alpha-beta')));
  IF counts->>'added' <> '0' OR counts->>'updated' <> '1' THEN RAISE EXCEPTION 'Cross-date reschedule failed'; END IF;
  -- Identical second refresh is idempotent.
  counts := public.sync_darts_fixtures(jsonb_build_array(jsonb_build_object(
    'player_a', 'Fixture Sync Test Alpha', 'player_b', 'Fixture Sync Test Beta',
    'starts_at', '2099-11-22T19:00:00Z', 'external_event_id', 'fixture-sync-test:alpha-beta')));
  IF counts->>'added' <> '0' OR counts->>'updated' <> '0' OR counts->>'unchanged' <> '1' THEN RAISE EXCEPTION 'Repeated refresh duplicated a fixture'; END IF;
  -- A manually corrected start time is protected from the provider sync.
  UPDATE public.matches SET starts_at_manual = true WHERE id = fixture_id;
  counts := public.sync_darts_fixtures(jsonb_build_array(jsonb_build_object(
    'player_a', 'Fixture Sync Test Alpha', 'player_b', 'Fixture Sync Test Beta',
    'starts_at', '2099-11-22T21:30:00Z', 'external_event_id', 'fixture-sync-test:alpha-beta')));
  IF counts->>'skipped' <> '1' OR NOT EXISTS (SELECT 1 FROM public.matches WHERE id = fixture_id AND starts_at = '2099-11-22T19:00:00Z' AND starts_at_manual) THEN
    RAISE EXCEPTION 'Manually corrected start time was overwritten: %', counts;
  END IF;
  -- Same time from the provider is still unchanged, not skipped.
  counts := public.sync_darts_fixtures(jsonb_build_array(jsonb_build_object(
    'player_a', 'Fixture Sync Test Alpha', 'player_b', 'Fixture Sync Test Beta',
    'starts_at', '2099-11-22T19:00:00Z', 'external_event_id', 'fixture-sync-test:alpha-beta')));
  IF counts->>'unchanged' <> '1' THEN RAISE EXCEPTION 'Manual row with matching time should be unchanged: %', counts; END IF;
  -- A manual upsert (CSV / Add a Match) may correct a protected time, and never duplicates.
  counts := public.sync_darts_fixtures(jsonb_build_array(jsonb_build_object(
    'player_a', 'Fixture Sync Test Alpha', 'player_b', 'Fixture Sync Test Beta',
    'starts_at', '2099-11-22T20:00:00Z', 'external_event_id', 'fixture-sync-test:alpha-beta',
    'starts_at_manual', true)));
  IF counts->>'added' <> '0' OR counts->>'updated' <> '1' OR NOT EXISTS (SELECT 1 FROM public.matches WHERE id = fixture_id AND starts_at = '2099-11-22T20:00:00Z' AND starts_at_manual) THEN
    RAISE EXCEPTION 'Manual upsert did not correct the protected time: %', counts;
  END IF;
  UPDATE public.matches SET score_a = 5, score_b = 3, status = 'finished' WHERE id = fixture_id;
  counts := public.sync_darts_fixtures(jsonb_build_array(jsonb_build_object(
    'player_a', 'Fixture Sync Test Alpha', 'player_b', 'Fixture Sync Test Beta',
    'starts_at', '2099-11-22T21:00:00Z', 'external_event_id', 'fixture-sync-test:alpha-beta')));
  IF counts->>'skipped' <> '1' OR NOT EXISTS (SELECT 1 FROM public.matches WHERE id = fixture_id AND score_a = 5 AND score_b = 3 AND status = 'finished' AND starts_at = '2099-11-22T19:00:00Z') THEN
    RAISE EXCEPTION 'Finished results were modified';
  END IF;
  -- Name variants (7 Dec 2026): "Fred Krueger" is "Frederick
  -- Krueger" — a calendar row with the short form must update the
  -- API row, not insert a second fixture.
  INSERT INTO public.matches(player_a, player_b, tournament, starts_at)
  VALUES ('Gian van Veen', 'Frederick Krueger', 'World Darts Championship', '2099-12-12T02:30:00Z')
  RETURNING id INTO fixture_id;
  counts := public.sync_darts_fixtures(jsonb_build_array(jsonb_build_object(
    'player_a', 'Fred Krueger', 'player_b', 'Gian van Veen',
    'tournament', 'World Darts Championship', 'starts_at', '2099-12-13T19:50:00Z', 'external_event_id', null)));
  IF counts->>'added' <> '0' OR counts->>'updated' <> '1' THEN RAISE EXCEPTION 'Name-variant duplicate check failed: %', counts; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.matches WHERE id = fixture_id AND player_a = 'Gian van Veen' AND player_b = 'Frederick Krueger' AND starts_at = '2099-12-13T19:50:00Z') THEN
    RAISE EXCEPTION 'Name-variant upsert must keep the stored full names and new time';
  END IF;
  -- Same surname + first initial, different person: "Michael Smith"
  -- vs "Matthew Smith" must NOT match — a genuinely different
  -- fixture is added, never merged.
  counts := public.sync_darts_fixtures(jsonb_build_array(jsonb_build_object(
    'player_a', 'Matthew Smith', 'player_b', 'Gary Anderson',
    'tournament', 'World Darts Championship', 'starts_at', '2099-12-13T19:50:00Z', 'external_event_id', null)));
  IF counts->>'added' <> '1' THEN RAISE EXCEPTION 'Different-player fixture was not added: %', counts; END IF;
  IF has_function_privilege('authenticated', 'public.sync_darts_fixtures(jsonb)', 'EXECUTE') OR has_function_privilege('anon', 'public.sync_darts_fixtures(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Fixture RPC must be privileged only';
  END IF;
END;
$$;
ROLLBACK;