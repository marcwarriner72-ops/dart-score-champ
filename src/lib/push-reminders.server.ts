import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { pushDb } from "./push-types";
import { sendPushToUser, type PushSendResult } from "./push-send.server";

/**
 * Missing-predictions nudge: 60 minutes before the first match of a
 * session, opted-in players who have not predicted every match in that
 * session get one Web Push. No DataSportAPI calls are made here, so this
 * costs nothing against the 100/day provider budget.
 *
 * Reminder window: a session is due when its first match starts between
 * 55 and 75 minutes from now. The Job that calls this route should run
 * every 15 minutes, so the 20-minute window is wider than the cadence —
 * if one run is missed, the next still catches the session.
 *
 * Dedupe: one nudge per player per session, ever, recorded in
 * push_reminder_log (primary key user_id + session_key). A run first
 * checks the log, then sends, then records the send — so a failed send
 * (e.g. VAPID not configured yet) does NOT burn the session: the next
 * run tries again. Two runs overlapping could in theory double-send;
 * in practice the cron runs 15 minutes apart and the log check makes
 * that a narrow race, and a duplicate nudge is low-harm.
 *
 * A "session" is a group of matches sharing a tournament, a session
 * label (Afternoon/Evening) and a session day. The session day starts
 * at 06:00 UTC, so an evening session whose matches run past midnight
 * (19:00 + staggered starts) still counts as one session, and the
 * provider's old habit of stamping a whole session 19:00 groups
 * correctly too. The session start is the earliest starts_at in it.
 */

export const REMINDER_MIN_BEFORE = 60;
/** Due when the first match starts between 55 and 75 minutes from now. */
export const REMINDER_WINDOW_EARLY_MINUTES = 55;
export const REMINDER_WINDOW_LATE_MINUTES = 75;

export function sessionDayKey(startsAt: string): string {
  const day = new Date(new Date(startsAt).getTime() - 6 * 60 * 60 * 1000);
  return day.toISOString().slice(0, 10);
}

export type SessionMatch = {
  id: string;
  starts_at: string;
  tournament: string | null;
  session: string | null;
};

export type SessionGroup = {
  key: string;
  tournament: string;
  session: string;
  startsAt: string;
  matchIds: string[];
};

export function groupMatchesIntoSessions(matches: SessionMatch[]): SessionGroup[] {
  const groups = new Map<string, SessionGroup>();
  for (const match of matches) {
    const key = `${match.tournament ?? "Other"}|${sessionDayKey(match.starts_at)}|${match.session ?? "Session"}`;
    const group = groups.get(key) ?? {
      key,
      tournament: match.tournament ?? "Other",
      session: match.session ?? "Session",
      startsAt: match.starts_at,
      matchIds: [],
    };
    if (match.starts_at < group.startsAt) group.startsAt = match.starts_at;
    group.matchIds.push(match.id);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/** True when a session's first match starts 55–75 minutes from now. */
export function isSessionDue(startsAt: string, now: Date): boolean {
  const minutes = (new Date(startsAt).getTime() - now.getTime()) / 60000;
  return minutes > REMINDER_WINDOW_EARLY_MINUTES && minutes <= REMINDER_WINDOW_LATE_MINUTES;
}

export type ReminderRunSummary = {
  sessionsDue: number;
  sessions: string[];
  usersNudged: number;
  pushes: PushSendResult;
  skippedAlreadySent: number;
  skippedAllPredicted: number;
  sendErrors: number;
};

async function wasReminded(
  db: SupabaseClient<Database>,
  userId: string,
  sessionKey: string,
): Promise<boolean> {
  const { data, error } = await pushDb(db)
    .from("push_reminder_log")
    .select("user_id")
    .eq("user_id", userId)
    .eq("session_key", sessionKey)
    .maybeSingle();
  if (error) throw new Error("Could not check the reminder log.");
  return !!data;
}

async function markReminded(
  db: SupabaseClient<Database>,
  userId: string,
  sessionKey: string,
): Promise<void> {
  const { error } = await pushDb(db)
    .from("push_reminder_log")
    .upsert({ user_id: userId, session_key: sessionKey }, { onConflict: "user_id,session_key", ignoreDuplicates: true });
  if (error) throw new Error("Could not record the reminder.");
}

/**
 * Find sessions due in the reminder window and nudge opted-in players
 * who have not predicted every match in the session. Returns a summary
 * for the cron log. One player's failure never stops the next player.
 */
export async function sendMissingPredictionReminders(
  db: SupabaseClient<Database>,
  now = new Date(),
): Promise<ReminderRunSummary> {
  const summary: ReminderRunSummary = {
    sessionsDue: 0,
    sessions: [],
    usersNudged: 0,
    pushes: { sent: 0, gone: 0, failed: 0 },
    skippedAlreadySent: 0,
    skippedAllPredicted: 0,
    sendErrors: 0,
  };

  // Matches starting in the next 6 hours: enough to group whole sessions
  // (staggered evening sessions run past midnight), still a small query.
  const horizon = new Date(now.getTime() + 6 * 60 * 60 * 1000).toISOString();
  const { data: matches, error: matchesError } = await db
    .from("matches")
    .select("id,starts_at,tournament,session,player_a,player_b")
    .eq("status", "upcoming")
    .gt("starts_at", now.toISOString())
    .lte("starts_at", horizon)
    .order("starts_at", { ascending: true });
  if (matchesError) throw new Error("Could not load upcoming matches.");
  // Placeholder fixtures (players/times unconfirmed, names like "Winner
  // of Aspinall v van Schie") cannot be predicted on, so they never
  // count towards a missing-predictions nudge. Mirrors the
  // merge_placeholder_fixture trigger's definition.
  const predictable = (matches ?? []).filter(
    (m) => !/^winner/i.test(m.player_a) && !/^winner/i.test(m.player_b),
  );
  const sessions = groupMatchesIntoSessions(predictable).filter((s) => isSessionDue(s.startsAt, now));
  summary.sessionsDue = sessions.length;
  summary.sessions = sessions.map((s) => s.key);
  if (!sessions.length) return summary;

  // Opted-in players only — push_opt_ins.enabled. A player with no
  // stored subscription simply receives nothing (their local reminders
  // still fire while the app is open).
  const { data: optIns, error: optInError } = await db
    .from("push_opt_ins")
    .select("user_id")
    .eq("enabled", true);
  if (optInError) throw new Error("Could not load opted-in players.");
  const userIds = (optIns ?? []).map((o) => o.user_id);
  if (!userIds.length) return summary;

  for (const session of sessions) {
    const { data: predictions, error: predictionsError } = await db
      .from("predictions")
      .select("user_id,match_id")
      .in("match_id", session.matchIds);
    if (predictionsError) throw new Error("Could not load predictions for the session.");
    const predictedByUser = new Map<string, Set<string>>();
    for (const p of predictions ?? []) {
      const set = predictedByUser.get(p.user_id) ?? new Set<string>();
      set.add(p.match_id);
      predictedByUser.set(p.user_id, set);
    }

    for (const userId of userIds) {
      const predicted = predictedByUser.get(userId)?.size ?? 0;
      const missing = session.matchIds.length - predicted;
      if (missing <= 0) {
        summary.skippedAllPredicted += 1;
        continue;
      }
      if (await wasReminded(db, userId, session.key)) {
        summary.skippedAlreadySent += 1;
        continue;
      }
      try {
        const result = await sendPushToUser(db, userId, {
          title: "Darts Predictor League",
          body: `${session.tournament} starts in an hour — you haven't predicted ${missing} match${missing === 1 ? "" : "es"} yet. Tap to pick your winners.`,
          url: "/predict",
          tag: `reminder-${session.key}`,
        });
        summary.pushes.sent += result.sent;
        summary.pushes.gone += result.gone;
        summary.pushes.failed += result.failed;
        // Only record the nudge when something actually reached the
        // player (or a dead subscription was cleaned up). If nothing
        // was delivered — e.g. they have no subscription yet — the
        // next run tries again instead of burning the session.
        if (result.sent > 0 || result.gone > 0) {
          await markReminded(db, userId, session.key);
        }
        if (result.sent > 0) summary.usersNudged += 1;
      } catch {
        // One player's failure (e.g. VAPID not configured) must not
        // stop the next player, and must not burn their session.
        summary.sendErrors += 1;
      }
    }
  }
  return summary;
}
