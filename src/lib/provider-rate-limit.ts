/**
 * Shared DataSportAPI pacing and error classification, used by all
 * three sync jobs (fixtures, results, live).
 *
 * Why this exists — 6 Dec 2026: the fixture sync kept hitting
 * HTTP 429 even though the daily allowance was nowhere near spent
 * (27 logged calls across 5–6 Dec, 480 remaining just before the
 * 09:27 press). The cause was a per-minute BURST limit, not the
 * daily one: DataSportAPI's Free trial allows 10 requests/minute
 * separately from its 500/day quota, and the fixture job fired a
 * 30-day sweep as 30 requests at once via Promise.all. The provider
 * accepted the first 10 and rejected the rest. The daily budget
 * (api-budget.ts, 90 calls) never saw it coming, because the burst
 * happens inside a single run.
 *
 * So: every provider call in every job goes through one pacer here,
 * sequential, at least 10 seconds apart — at most 6 calls a minute,
 * comfortably under the provider's 10/minute. A 30-date sweep now
 * takes ~5 minutes instead of a few seconds, which is fine for a
 * job that runs every 6 hours, and the fixture sync upserts each
 * date as it goes, so a run that dies halfway keeps its progress.
 *
 * Limitation to know about: the pacer lives in this process. Two
 * jobs running in different server processes at the same moment
 * cannot see each other's pacing — but the jobs are scheduled
 * minutes apart (fixtures 6-hourly, results 30-minutely, live at
 * most every 15 minutes and only while a match is in play), so in
 * practice they do not overlap. The daily budget remains the
 * backstop for total volume.
 */

export const PROVIDER_MAX_REQUESTS_PER_MINUTE = 10;

/** Paced target: 6 calls a minute, comfortably under the provider's 10. */
export const PROVIDER_PACED_REQUESTS_PER_MINUTE = 6;

/** Minimum gap between two provider calls: 10 seconds (60 / 6). */
export const PROVIDER_MIN_GAP_MS = 10_000;

export type ProviderErrorKind =
  | "rate_limited"
  | "quota_exceeded"
  | "trial_ended"
  | "unauthorized"
  | "provider_error";

export type ProviderErrorClassification = {
  kind: ProviderErrorKind;
  /** Provider error code found in the response body, if any (e.g. "free_trial_ended"). */
  errorCode: string | null;
  retryAfterSeconds: number | null;
};

/** Read a Retry-After header (seconds, or an HTTP date) if present. */
export function parseRetryAfter(
  headers: Headers | Record<string, string | null | undefined>,
): number | null {
  const raw =
    typeof (headers as Headers).get === "function"
      ? (headers as Headers).get("Retry-After")
      : (headers as Record<string, string | null | undefined>)["retry-after"] ??
        (headers as Record<string, string | null | undefined>)["Retry-After"];
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const asDate = Date.parse(trimmed);
  if (!Number.isNaN(asDate)) return Math.max(0, Math.round((asDate - Date.now()) / 1000));
  return null;
}

function errorCodeFromBody(bodyText: string): string | null {
  const match = /"code"\s*:\s*"([^"]+)"/i.exec(bodyText) ??
    /\b(free_trial_ended|free-trial-ended|quota_exceeded|rate_limited|rate-limit(?:ed)?|too_many_requests)\b/i.exec(bodyText);
  return match?.[1]?.toLowerCase().replace(/-/g, "_") ?? null;
}

/**
 * Classify a failed provider response. The error code is taken from
 * the response body when present — the body itself is never surfaced
 * (it can echo credentials), only the code and the kind are kept.
 * A 402 is a trial/quota problem, NOT a rate limit: retrying it as
 * if it were a burst just burns calls on a dead key.
 */
export function classifyProviderError(
  status: number,
  bodyText = "",
  retryAfterSeconds: number | null = null,
): ProviderErrorClassification {
  const errorCode = errorCodeFromBody(bodyText);
  if (status === 401) return { kind: "unauthorized", errorCode, retryAfterSeconds };
  if (status === 402) {
    if (errorCode === "free_trial_ended") return { kind: "trial_ended", errorCode, retryAfterSeconds };
    return { kind: "quota_exceeded", errorCode, retryAfterSeconds };
  }
  if (status === 429) {
    if (errorCode === "free_trial_ended") return { kind: "trial_ended", errorCode, retryAfterSeconds };
    if (errorCode === "quota_exceeded") return { kind: "quota_exceeded", errorCode, retryAfterSeconds };
    return { kind: "rate_limited", errorCode, retryAfterSeconds };
  }
  return { kind: "provider_error", errorCode, retryAfterSeconds };
}

/**
 * User-facing message for a failed provider call. Safe to show to an
 * admin: it names the status and the kind, never the response body.
 * A 402 trial-ended message says so plainly, so nobody keeps
 * pressing sync on a key that needs a plan check instead.
 */
export function providerErrorMessage(status: number, classification: ProviderErrorClassification): string {
  switch (classification.kind) {
    case "trial_ended":
      return `DataSportsAPI returned HTTP ${status}. The provider free trial has ended (free_trial_ended) — check the DataSportAPI account plan; pacing cannot fix this. No fixtures were changed.`;
    case "quota_exceeded":
      return `DataSportsAPI returned HTTP ${status}. The provider daily quota is exhausted; try again tomorrow. No fixtures were changed.`;
    case "rate_limited":
      return `DataSportsAPI returned HTTP ${status}. Your provider request limit was reached; try again later. No fixtures were changed.`;
    case "unauthorized":
      return `DataSportsAPI returned HTTP ${status}. Check your saved API key. No fixtures were changed.`;
    default:
      return `DataSportsAPI returned HTTP ${status}. The provider could not supply fixtures; try again later. No fixtures were changed.`;
  }
}

/** An error from a provider call, carrying its classification so callers can tell a burst from a dead trial. */
export class ProviderApiError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status: number;
  readonly retryAfterSeconds: number | null;
  constructor(status: number, classification: ProviderErrorClassification) {
    super(providerErrorMessage(status, classification));
    this.name = "ProviderApiError";
    this.kind = classification.kind;
    this.status = status;
    this.retryAfterSeconds = classification.retryAfterSeconds;
  }
}

/**
 * Build the error to throw for a failed provider response, from the
 * status, headers and (bounded) body text. Logs nothing here — the
 * caller logs the classification (kind / code / retry-after), never
 * the body.
 */
export function providerErrorFromResponse(
  status: number,
  headers: Headers | Record<string, string | null | undefined>,
  bodyText = "",
): ProviderApiError {
  const classification = classifyProviderError(status, bodyText, parseRetryAfter(headers));
  return new ProviderApiError(status, classification);
}

/**
 * Paces provider calls: at most one call per `minGapMs`, across
 * every caller that shares an instance. `waitForSlot` is called
 * BEFORE sending a request (reserving the slot), and the call count
 * is incremented by the caller before the fetch, so the usage log
 * matches what the provider saw even when a call fails.
 *
 * The clock and sleep are injectable so tests can drive the pacing
 * without waiting real seconds.
 */
export class ProviderRateLimiter {
  private lastCallAt: number | null = null;

  constructor(
    private readonly minGapMs: number = PROVIDER_MIN_GAP_MS,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
    private readonly now: () => number = () => Date.now(),
  ) {}

  async waitForSlot(): Promise<void> {
    const started = this.now();
    if (this.lastCallAt !== null) {
      const wait = this.lastCallAt + this.minGapMs - started;
      if (wait > 0) await this.sleep(wait);
    }
    this.lastCallAt = this.now();
  }

  /** Test/support hook: forget any previous call (e.g. a fresh process). */
  reset(): void {
    this.lastCallAt = null;
  }
}

/** The one limiter every sync job shares in this process. */
export const sharedProviderLimiter = new ProviderRateLimiter();

/**
 * api_usage_log mode for a run that failed, keeping the run type
 * visible: "sweep-failed", "routine-failed", "manual-failed".
 * A failed manual press is a failure, not a "manual" success — the
 * old code logged it as "manual", which hid it from the failed-run
 * counts and from the sweep-attempt check.
 */
export function failureMode(mode: string): string {
  return `${mode}-failed`;
}

/**
 * api_usage_log mode for a run that hit a dead trial (402
 * free_trial_ended). Stored on its own so the fixture sync can spot
 * it on the next run and refuse to burn more calls on a key that
 * needs a plan check instead of a retry.
 */
export const TRIAL_ENDED_MODE = "trial-ended";

export function isTrialEndedMode(mode: string | null | undefined): boolean {
  return mode === TRIAL_ENDED_MODE || (mode?.endsWith("-trial-ended") ?? false);
}
