import { describe, expect, it } from "vitest";
import {
  PROVIDER_MAX_REQUESTS_PER_MINUTE,
  PROVIDER_MIN_GAP_MS,
  PROVIDER_PACED_REQUESTS_PER_MINUTE,
  ProviderRateLimiter,
  classifyProviderError,
  failureMode,
  isTrialEndedMode,
  parseRetryAfter,
  providerErrorMessage,
  sharedProviderLimiter,
} from "./provider-rate-limit";

describe("provider pacing", () => {
  it("paces at 6 calls a minute, under the provider's 10/minute limit", () => {
    expect(PROVIDER_MAX_REQUESTS_PER_MINUTE).toBe(10);
    expect(PROVIDER_PACED_REQUESTS_PER_MINUTE).toBe(6);
    expect(PROVIDER_MIN_GAP_MS).toBe(10_000);
    expect(PROVIDER_PACED_REQUESTS_PER_MINUTE).toBeLessThan(PROVIDER_MAX_REQUESTS_PER_MINUTE);
  });

  it("lets the first call through immediately and spaces the next ones 10 seconds apart", async () => {
    let now = 1_000_000;
    const slept: number[] = [];
    const limiter = new ProviderRateLimiter(
      10_000,
      async (ms) => {
        slept.push(ms);
        now += ms;
      },
      () => now,
    );
    await limiter.waitForSlot();
    expect(slept).toEqual([]);
    await limiter.waitForSlot();
    expect(slept).toEqual([10_000]);
    // A call 10 seconds after the last one needs no wait.
    now += 10_000;
    await limiter.waitForSlot();
    expect(slept).toEqual([10_000]);
  });

  it("shares one limiter across jobs in this process", () => {
    expect(sharedProviderLimiter).toBeInstanceOf(ProviderRateLimiter);
  });
});

describe("provider error classification", () => {
  it("treats a 429 as a rate limit, not a dead key", () => {
    const c = classifyProviderError(429, "");
    expect(c.kind).toBe("rate_limited");
    expect(providerErrorMessage(429, c)).toContain("request limit was reached");
  });
  it("treats a 402 free_trial_ended as a dead trial, distinct from a rate limit", () => {
    const c = classifyProviderError(402, '{"error":{"code":"free_trial_ended"}}');
    expect(c.kind).toBe("trial_ended");
    expect(c.errorCode).toBe("free_trial_ended");
    expect(providerErrorMessage(402, c)).toContain("free trial has ended");
    expect(providerErrorMessage(402, c)).toContain("pacing cannot fix this");
  });
  it("treats a 402 without a trial code as an exhausted quota", () => {
    expect(classifyProviderError(402, "").kind).toBe("quota_exceeded");
    expect(classifyProviderError(429, '{"error":{"code":"quota_exceeded"}}').kind).toBe("quota_exceeded");
  });
  it("treats 401 as an auth problem and other statuses as provider errors", () => {
    expect(classifyProviderError(401, "").kind).toBe("unauthorized");
    expect(classifyProviderError(500, "").kind).toBe("provider_error");
  });
  it("reads Retry-After in seconds", () => {
    expect(parseRetryAfter({ "Retry-After": "60" })).toBe(60);
    expect(parseRetryAfter({})).toBeNull();
  });
});

describe("failure modes in api_usage_log", () => {
  it("labels a failed run as failed, keeping the run type", () => {
    expect(failureMode("sweep")).toBe("sweep-failed");
    expect(failureMode("routine")).toBe("routine-failed");
    expect(failureMode("manual")).toBe("manual-failed");
  });
  it("spots a trial-ended run so the next run does not retry a dead key", () => {
    expect(isTrialEndedMode("trial-ended")).toBe(true);
    expect(isTrialEndedMode("sweep-failed")).toBe(false);
    expect(isTrialEndedMode("manual")).toBe(false);
    expect(isTrialEndedMode(null)).toBe(false);
  });
});
