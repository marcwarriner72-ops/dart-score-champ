import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

/**
 * Daily DataSportAPI budget. The Free plan is 100 calls a day (some
 * provider docs describe a 500/day trial instead); target 90 so a run
 * never spends the last few calls the provider counts differently, and
 * so a 429 still leaves room for the next day's grading.
 *
 * Every sync reads this before touching the provider, and every sync
 * logs its calls to api_usage_log, so the count below is the real
 * total across the fixture, live and results jobs — not a per-job guess.
 * The provider's own 429 remains the backstop: a run that hits it
 * stops immediately, as before. Note the daily budget is NOT the only
 * limit: the provider also allows only 10 requests/minute, so calls
 * are paced at most 6/minute through the shared limiter in
 * provider-rate-limit.ts — a burst is a 429 even with daily calls
 * still left (6 Dec 2026).
 */
export const DAILY_API_CALL_BUDGET = 90;

/**
 * Live polling stops at 80 calls used, keeping the last calls of the
 * day for the results sync — grading finished matches matters more
 * than a live leg score.
 */
export const LIVE_POLL_BUDGET_LIMIT = 80;

export function utcTodayStart(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
}

/** Pure check, used by the syncs and the tests. */
export function withinBudget(usedToday: number, needed = 1, budget: number = DAILY_API_CALL_BUDGET): boolean {
  return usedToday + needed <= budget;
}

/**
 * How many provider calls today's api_usage_log rows already account
 * for. Fails open (returns 0) if the log cannot be read — a logging
 * hiccup must not block grading; the provider's 429 is the backstop.
 */
export async function callsUsedToday(db: SupabaseClient<Database>, now = new Date()): Promise<number> {
  const { data, error } = await db
    .from("api_usage_log")
    .select("calls")
    .gte("logged_at", utcTodayStart(now))
    .limit(1000);
  if (error || !data) return 0;
  return data.reduce((sum, row) => sum + (row.calls ?? 0), 0);
}
