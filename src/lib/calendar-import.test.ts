import { expect, test } from "vitest";
import {
  CALENDAR_IMPORT_MAX_DAYS,
  buildCalendarFixtures,
  parseIcs,
  splitMissingFixtures,
  validateCalendarRange,
} from "./darts-sync.server";

const SAMPLE_ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "UID:worlds-r1-11dec@cswdarts.co.uk",
  "DTSTART:20261211T190000Z",
  "DTEND:20261211T230000Z",
  "SUMMARY:World Darts Championship: Round 1, 7pm (Sky Sports)",
  "LOCATION:Alexandra Palace, London",
  "DESCRIPTION:Order of play: Luke Littler v Michael van Gerwen; Michael Smith v Gary Anderson. Best of 5 sets.",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:worlds-r1-12dec@cswdarts.co.uk",
  "DTSTART:20261212T123000Z",
  "DTEND:20261212T170000Z",
  "SUMMARY:World Darts Championship: Round 1, 12:30pm (Sky Sports)",
  "LOCATION:Alexandra Palace, London",
  "DESCRIPTION:Order of play: Gerwyn Price v Rob Cross. Best of 5 sets.",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:worlds-allday@cswdarts.co.uk",
  "DTSTART;VALUE=DATE:20261213",
  "SUMMARY:World Darts Championship: Round 1",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:worlds-r1-20dec@cswdarts.co.uk",
  "DTSTART:20261220T190000Z",
  "DTEND:20261220T230000Z",
  "SUMMARY:World Darts Championship: Round 2, 7pm (Sky Sports)",
  "LOCATION:Alexandra Palace, London",
  "DESCRIPTION:Order of play to be confirmed.",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

const ROSTER = [
  "Luke Littler",
  "Michael van Gerwen",
  "Michael Smith",
  "Gary Anderson",
  "Gerwyn Price",
  "Rob Cross",
];

const NOW = new Date("2026-12-06T12:00:00Z");

function range(start: string, end: string) {
  return validateCalendarRange(start, end);
}

test("parses calendar events, marking the all-day one", () => {
  const events = parseIcs(SAMPLE_ICS);
  expect(events).toHaveLength(4);
  expect(events[2]?.allDay).toBe(true);
  expect(events[0]?.summary).toContain("World Darts Championship");
});

test("imports only sessions inside the chosen date range", () => {
  const { start, end } = range("2026-12-11", "2026-12-12");
  const built = buildCalendarFixtures(parseIcs(SAMPLE_ICS), ROSTER, start, end, NOW);
  expect(built.sessions).toBe(2);
  expect(built.fixtures).toHaveLength(3);
  expect(built.fixtures.map((f) => f.player_a)).toEqual([
    "Luke Littler",
    "Michael Smith",
    "Gerwyn Price",
  ]);
});

test("labels afternoon/evening sessions and staggers matches 25 minutes apart", () => {
  const { start, end } = range("2026-12-11", "2026-12-12");
  const built = buildCalendarFixtures(parseIcs(SAMPLE_ICS), ROSTER, start, end, NOW);
  const [first, second, third] = built.fixtures;
  expect(first?.session).toBe("Evening");
  expect(first?.starts_at).toBe("2026-12-11T19:00:00.000Z");
  expect(second?.starts_at).toBe("2026-12-11T19:25:00.000Z");
  expect(second?.match_label).toBe("Match 2");
  expect(third?.session).toBe("Afternoon");
  expect(third?.starts_at).toBe("2026-12-12T12:30:00.000Z");
  expect(first?.format).toBe("sets");
  expect(first?.country).toBe("GB");
});

test("skips all-day events and sessions with no order of play yet", () => {
  const { start, end } = range("2026-12-11", "2026-12-20");
  const built = buildCalendarFixtures(parseIcs(SAMPLE_ICS), ROSTER, start, end, NOW);
  expect(built.sessions).toBe(2);
  expect(built.sessionsWithoutOrderOfPlay).toBe(1);
  expect(built.fixtures).toHaveLength(3);
});

test("skips fixtures that have already started", () => {
  const { start, end } = range("2026-12-11", "2026-12-12");
  const built = buildCalendarFixtures(
    parseIcs(SAMPLE_ICS),
    ROSTER,
    start,
    end,
    new Date("2026-12-11T19:10:00Z"),
  );
  expect(built.pastSkipped).toBe(1);
  expect(built.fixtures.map((f) => f.player_a)).toEqual(["Michael Smith", "Gerwyn Price"]);
});

test("add-only: a fixture already in the database is never sent again, whatever its time", () => {
  const { start, end } = range("2026-12-11", "2026-12-12");
  const built = buildCalendarFixtures(parseIcs(SAMPLE_ICS), ROSTER, start, end, NOW);
  // Littler v van Gerwen already exists — reversed order, and with a
  // hand-corrected 20:00 time instead of the calendar's 19:00 estimate.
  const existing = [
    { player_a: "Michael van Gerwen", player_b: "Luke Littler", starts_at: "2026-12-11T20:00:00.000Z" },
  ];
  const { missing, alreadyThere } = splitMissingFixtures(built.fixtures, existing);
  expect(alreadyThere).toBe(1);
  expect(missing).toHaveLength(2);
  expect(missing.map((f) => f.player_a)).toEqual(["Michael Smith", "Gerwyn Price"]);
  // The missing rows are not flagged manual, so the API sync can still
  // correct their estimated times later.
  expect(missing.every((f) => f.starts_at_manual === false)).toBe(true);
});

test("same pair on a different date is a different fixture", () => {
  const { start, end } = range("2026-12-11", "2026-12-12");
  const built = buildCalendarFixtures(parseIcs(SAMPLE_ICS), ROSTER, start, end, NOW);
  const existing = [
    { player_a: "Luke Littler", player_b: "Michael van Gerwen", starts_at: "2026-12-12T19:00:00.000Z" },
  ];
  const { missing, alreadyThere } = splitMissingFixtures(built.fixtures, existing);
  expect(alreadyThere).toBe(0);
  expect(missing).toHaveLength(3);
});

test("dedupes the same fixture twice in one import", () => {
  const { start, end } = range("2026-12-11", "2026-12-12");
  const built = buildCalendarFixtures(parseIcs(SAMPLE_ICS), ROSTER, start, end, NOW);
  const doubled = [...built.fixtures, ...built.fixtures];
  const { missing, alreadyThere } = splitMissingFixtures(doubled, []);
  expect(missing).toHaveLength(3);
  expect(alreadyThere).toBe(3);
});

test("range validation: end before start, over the limit, and bad dates throw", () => {
  expect(() => range("2026-12-12", "2026-12-11")).toThrow("before the start date");
  expect(() => range("2026-12-01", "2027-01-01")).toThrow(`${CALENDAR_IMPORT_MAX_DAYS} days or less`);
  expect(() => range("11/12/2026", "2026-12-12")).toThrow("Pick a start and end date");
  expect(() => range("2026-02-30", "2026-03-01")).toThrow("Pick a start and end date");
  const ok = range("2026-12-01", "2026-12-31");
  expect(ok.start.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  expect(ok.end.toISOString()).toBe("2027-01-01T00:00:00.000Z");
});
