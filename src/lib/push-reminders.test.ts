import { describe, expect, it } from "vitest";
import {
  groupMatchesIntoSessions,
  isSessionDue,
  REMINDER_WINDOW_EARLY_MINUTES,
  REMINDER_WINDOW_LATE_MINUTES,
  sessionDayKey,
} from "./push-reminders.server";

describe("session day", () => {
  it("an evening session running past midnight is one session day", () => {
    expect(sessionDayKey("2026-12-11T19:00:00Z")).toBe("2026-12-11");
    expect(sessionDayKey("2026-12-12T00:15:00Z")).toBe("2026-12-11");
    expect(sessionDayKey("2026-12-12T12:30:00Z")).toBe("2026-12-12");
  });
});

describe("session grouping", () => {
  it("a whole session stamped 19:00 groups as one session", () => {
    const sessions = groupMatchesIntoSessions([
      { id: "1", starts_at: "2026-12-11T19:00:00Z", tournament: "World Darts Championship", session: "Evening" },
      { id: "2", starts_at: "2026-12-11T19:00:00Z", tournament: "World Darts Championship", session: "Evening" },
      { id: "3", starts_at: "2026-12-12T12:30:00Z", tournament: "World Darts Championship", session: "Afternoon" },
    ]);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]!.key).toBe("World Darts Championship|2026-12-11|Evening");
    expect(sessions[0]!.matchIds).toEqual(["1", "2"]);
    expect(sessions[0]!.startsAt).toBe("2026-12-11T19:00:00Z");
  });

  it("staggered starts in one evening session share a key and the earliest start", () => {
    const sessions = groupMatchesIntoSessions([
      { id: "1", starts_at: "2026-12-11T19:00:00Z", tournament: "World Darts Championship", session: "Evening" },
      { id: "2", starts_at: "2026-12-11T19:45:00Z", tournament: "World Darts Championship", session: "Evening" },
      { id: "3", starts_at: "2026-12-12T00:15:00Z", tournament: "World Darts Championship", session: "Evening" },
    ]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.startsAt).toBe("2026-12-11T19:00:00Z");
    expect(sessions[0]!.matchIds).toEqual(["1", "2", "3"]);
  });
});

describe("reminder window", () => {
  const now = new Date("2026-12-11T17:45:00Z");
  it(`is due ${REMINDER_WINDOW_LATE_MINUTES} minutes before the first match`, () => {
    expect(isSessionDue("2026-12-11T19:00:00Z", now)).toBe(true);
  });
  it(`is due ${REMINDER_WINDOW_EARLY_MINUTES + 5} minutes before the first match`, () => {
    expect(isSessionDue("2026-12-11T18:45:00Z", now)).toBe(true);
  });
  it("is not due more than 75 minutes before the first match", () => {
    expect(isSessionDue("2026-12-11T19:30:00Z", now)).toBe(false);
  });
  it("is not due 45 minutes before the first match", () => {
    expect(isSessionDue("2026-12-11T18:30:00Z", now)).toBe(false);
  });
  it("is not due after the first match has started", () => {
    expect(isSessionDue("2026-12-11T17:30:00Z", now)).toBe(false);
  });
});
