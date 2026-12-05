# Lads Darts Predictor

Create a mobile-friendly web app for a "Darts Predictor League" for me and my friends. 

Key Features:

1. User Authentication: A simple login or name-selection screen so friends can log in and view their personal dashboard.

2. Admin Dashboard: A private section for me (the admin) to add upcoming darts matches (Player A vs Player B) and later input the final scores.

3. Prediction Page: A screen for users to see upcoming matches and submit their predictions (e.g., predicted winner and exact leg score).

4. Rules & Scoring: 

   - 3 points for guessing the exact winner AND the exact leg score.

   - 1 point for guessing the correct winner but the wrong leg score.

   - 0 points for an incorrect winner guess.

5. Leaderboard: A live ranking table sorting my friends from highest to lowest points based on their successful predictions.

Make the design look modern, clean, and optimized for a smartphone screen with dark mode accents.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://dart-score-champ.lovable.app

## Fixture sync (how fixtures and results get in)

Fixtures come from DataSportAPI (fixtures + results/180s) and from the
PDC calendar ICS feed — an admin should not have to type them in by hand.

- **Lookahead:** the fixture sync pulls today plus the next 6 days on its
  routine run, and the full 30 days only as a sweep — when the database
  has no upcoming match at all in days 8–30 (a new draw has been
  announced) and no sweep has run in the last 48 hours. That way a
  whole tournament draw (e.g. the World Championship, 11 Dec 2026 –
  3 Jan 2027) still comes in as soon as the provider names the players,
  without paying for 30 days on every run. Later rounds only appear
  once winners are known and named — TBC / "winner of…" pairings are
  skipped.
- **API budget (Free plan: 100 calls a day):** the three syncs share one
  daily budget of 90 calls, counted from `api_usage_log`, and each run
  stops before spending a call it does not have. Fixtures cost 7 calls
  on the first run of the day plus 2 on later runs (13/day), plus a
  30-call sweep at most every other day and only between tournaments.
  Live polling costs at most 1 call every 15 minutes and only while a
  match is inside its 4-hour playing window (0 on days with no
  matches), and it stops at 80 calls so grading keeps the last calls.
  Results cost 0 when there is nothing to grade, and on a match day
  about 1 day-feed per 30-minute check while matches are pending plus
  1 statistics call per newly finished match (for the 180s). Worst
  busy day is roughly 65–75 calls; a day with no matches is about 13.
  The daily ICS sync never calls DataSportAPI. A run that hits the
  provider's own 429 still stops immediately, as before.
- **Start times:** the provider only publishes the session start (e.g.
  19:00 for a whole evening session). The sync staggers matches in
  provider order (order of play) — 45 minutes per sets match, 30 per legs
  match. These are estimates, not published PDC times.
- **Protected times:** a start time set by hand (admin edit, Add a Match,
  CSV upload) is flagged `matches.starts_at_manual` and the provider sync
  will never overwrite it. Untick "Allow the fixture sync to change this
  start time" in the admin edit form to clear the protection.
- **No duplicates:** CSV upload and Add a Match go through the same
  upsert as the provider sync (provider ID first, else UTC date + player
  pair). Re-uploading a CSV updates the existing rows instead of
  creating twins. Finished / scored rows are never overwritten.

Manual start-time protection is live: migration `0018_protect_manual_start_times.sql`
applied 5 Dec 2026 (`matches.starts_at_manual` exists), so the admin edit
form and CSV upload can be used — those write the new column. (The same
SQL also exists as `0013_protect_manual_start_times.sql` from the GitHub
fix; that file was never in Lovable's migration journal — 0013 already
meant something else there — so it is inert and the 0018 copy is the
applied one.)

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/24647d33-dca6-4894-b543-ba7a74b6dd6d).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
