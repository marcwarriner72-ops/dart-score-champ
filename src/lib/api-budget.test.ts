import { describe, expect, it } from "vitest";
import { DAILY_API_CALL_BUDGET, LIVE_POLL_BUDGET_LIMIT, utcTodayStart, withinBudget } from "./api-budget";

describe("daily budget", () => {
  it("allows calls up to the 90-call cap", () => {
    expect(withinBudget(0)).toBe(true);
    expect(withinBudget(89)).toBe(true);
    expect(withinBudget(90)).toBe(false);
    expect(withinBudget(89, 2)).toBe(false);
  });
  it("live polling stops at 80 so grading keeps the last calls", () => {
    expect(LIVE_POLL_BUDGET_LIMIT).toBe(80);
    expect(withinBudget(79, 1, LIVE_POLL_BUDGET_LIMIT)).toBe(true);
    expect(withinBudget(80, 1, LIVE_POLL_BUDGET_LIMIT)).toBe(false);
    expect(DAILY_API_CALL_BUDGET).toBe(90);
  });
  it("today starts at UTC midnight", () => {
    expect(utcTodayStart(new Date("2026-12-11T20:00:00Z"))).toBe("2026-12-11T00:00:00.000Z");
  });
});
