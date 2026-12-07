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
- **Pacing (per-minute burst limit, found 6 Dec 2026):** the daily
  budget is not the only limit — the Free trial also allows only
  10 requests/minute, separately from the 500/day quota. The fixture
  sync used to fire a 30-day sweep as 30 requests at once, which
  429'd with 480 daily calls still left. Every provider call in all
  three jobs now goes through one shared limiter
  (`src/lib/provider-rate-limit.ts`): sequential, at least 10 seconds
  apart, at most 6/minute. A 30-date sweep therefore takes about
  5 minutes; each date is upserted as it is fetched, so a run that
  dies halfway keeps its progress, and the next sweep resumes from
  where it stopped instead of restarting. A failed sweep counts as a
  sweep attempt for the 48-hour gap, and a failed run is logged in
  `api_usage_log` as `sweep-failed` / `routine-failed` /
  `manual-failed` (a failed manual press used to log as `manual`,
  hiding the failure). Each call is counted *before* it is sent, so
  the log matches what the provider saw. A 429 (burst) and a 402 are
  told apart: a 402 `free_trial_ended` stops the run, logs mode
  `trial-ended`, and later runs refuse to spend calls on the dead
  key — pacing cannot fix an expired trial, and the provider's docs
  say accounts opened before 4 Dec 2026 have their trial end on
  7 Dec 2026, so check the DataSportAPI account plan.
- **Start times:** the provider only publishes the session start (e.g.
  19:00 for a whole evening session). The sync staggers matches in
  provider order (order of play) — 45 minutes per sets match, 30 per legs
  match. These are estimates, not published PDC times.
- **Protected times:** a start time set by hand (admin edit, Add a Match,
  CSV upload) is flagged `matches.starts_at_manual` and the provider sync
  will never overwrite it. Untick "Allow the fixture sync to change this
  start time" in the admin edit form to clear the protection.
- **No duplicates:** CSV upload and Add a Match go through the same
  upsert as the provider sync (provider ID first, else the same pairing
  in the same tournament within 3 days, whatever date it is stored
  under). Re-uploading a CSV updates the existing rows instead of
  creating twins. Finished / scored rows are never overwritten. The
  calendar import pre-filter uses the same windowed matching, and
  "PDC World Darts Championship" counts as "World Darts Championship"
  for matching (and is stored under the canonical name). Matching used
  to be the exact UTC date, which missed the 6 fixtures the API sync
  had staggered past midnight onto the next date — the calendar import
  added them a second time on 6 Dec 2026 (migration 0020, which must
  be applied in Lovable before publishing; Lovable does not run
  Git-added migrations). Names are matched as surname + first name,
  so a short form ("Fred Krueger"), a full name ("Frederick Krueger")
  and a bare initial ("F.") count as the same player — the calendar
  import added a "Fred" duplicate on 7 Dec 2026 because the old
  exact-name match missed it (migration 0021, same apply-in-Lovable
  rule). Two different players who share a surname and first initial
  (Michael Smith vs Matthew Smith) are deliberately NOT merged.

Manual start-time protection is live: migration `0018_protect_manual_start_times.sql`
applied 5 Dec 2026 (`matches.starts_at_manual` exists), so the admin edit
form and CSV upload can be used — those write the new column. (The same
SQL also exists as `0013_protect_manual_start_times.sql` from the GitHub
fix; that file was never in Lovable's migration journal — 0013 already
meant something else there — so it is inert and the 0018 copy is the
applied one.)

## Web Push (missing-predictions nudge)

Sixty minutes before the first match of a session, opted-in players who
have not predicted every match in that session get one push
notification — even when the app is closed. It costs no DataSportAPI
calls.

- **How it works:** the Nudge toggle in My Profile & Settings creates a
  Web Push subscription on that device (service worker `public/sw.js` +
  VAPID) and saves it in `push_subscriptions`. A scheduled job calls
  `POST /api/public/send-reminders` every 15 minutes; the route finds
  sessions whose first match starts 55–75 minutes away, checks
  `predictions` for each opted-in player, and sends one push per player
  per session ("World Championship starts in an hour — you haven't
  predicted N matches yet. Tap to pick your winners."). One nudge per
  player per session is recorded in `push_reminder_log`, so it never
  repeats. A player who has predicted every match in the session gets
  nothing. The local in-app reminders and the admin preset blasts still
  work alongside real push as a fallback.
- **VAPID keys (do this before publishing):** generate a pair once with
  `npx web-push generate-vapid-keys`. Put the PUBLIC key in Lovable twice
  — as the server secret `VAPID_PUBLIC_KEY` and as the client env var
  `VITE_VAPID_PUBLIC_KEY` (same value). Put the PRIVATE key in Lovable
  Secrets as `VAPID_PRIVATE_KEY` — server-only, never commit it or paste
  it into chat. `VAPID_SUBJECT` (a URL or mailto: identifying the sender)
  is optional and defaults to the live app URL. Until the keys are set,
  the Nudge toggle falls back to local-only reminders and the reminder
  route returns 502 — the app keeps working, push just stays off.
- **Migration 0019 (do this before publishing):** the file
  `drizzle/migrations/0019_push_subscriptions.sql` creates
  `push_subscriptions` and `push_reminder_log`. Like 0013 before it, a
  migration arriving via GitHub sync is NOT applied by Lovable
  automatically — apply it with Lovable AI in Build mode (~2–3 credits,
  as with 0018) or paste it into More → Database → Manage → SQL editor.
  The Nudge toggle saves a subscription on switch-on, so the tables
  must exist first.
- **Job (create in Lovable after publishing):** Lovable → Database →
  Manage → Jobs, add a job that POSTs to `/api/public/send-reminders`
  every 15 minutes (same pattern as the sync jobs). Jobs live in
  Lovable, not in this repo.
- **Testing on real phones:** after publishing, each player must have
  the Nudge toggle on (players who opted in before Web Push existed are
  subscribed automatically on next open, if notification permission is
  already granted). iPhone needs iOS 16.4+ and the app added to the Home
  Screen as a PWA; Android/Chrome work once the service worker is
  registered. Check DevTools → Application → Service Workers that
  `/sw.js` is registered, then trigger the route 60 minutes before a
  session and confirm the nudge arrives with the app closed.
- **Risk:** `web-push` sends with Node's http/https modules. If
  Lovable's server runtime does not provide them, the sender throws at
  send time and the route returns 502. In that case the sender needs
  replacing with a fetch + WebCrypto implementation; the subscription
  storage, routes and reminder logic would not need to change.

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
