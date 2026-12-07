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
    { player_a: "Michael van Gerwen", player_b: "Luke Littler", tournament: "World Darts Championship", starts_at: "2026-12-11T20:00:00.000Z" },
  ];
  const { missing, alreadyThere } = splitMissingFixtures(built.fixtures, existing);
  expect(alreadyThere).toBe(1);
  expect(missing).toHaveLength(2);
  expect(missing.map((f) => f.player_a)).toEqual(["Michael Smith", "Gerwyn Price"]);
  // The missing rows are not flagged manual, so the API sync can still
  // correct their estimated times later.
  expect(missing.every((f) => f.starts_at_manual === false)).toBe(true);
});

test("same pair on a different date within 3 days is the same fixture", () => {
  // 6 Dec 2026: the API sync staggered the 11 Dec evening session
  // past midnight, so its rows said 12 Dec while the calendar said
  // 11 Dec — and the import added them a second time. A pair stored
  // a day away in the same tournament must now count as already there.
  const { start, end } = range("2026-12-11", "2026-12-12");
  const built = buildCalendarFixtures(parseIcs(SAMPLE_ICS), ROSTER, start, end, NOW);
  const existing = [
    { player_a: "Luke Littler", player_b: "Michael van Gerwen", tournament: "World Darts Championship", starts_at: "2026-12-12T19:00:00.000Z" },
  ];
  const { missing, alreadyThere } = splitMissingFixtures(built.fixtures, existing);
  expect(alreadyThere).toBe(1);
  expect(missing).toHaveLength(2);
});

test("a name variant is the same fixture: Fred Krueger is Frederick Krueger", () => {
  // 7 Dec 2026: the calendar said "Fred Krueger" where the API row
  // said "Frederick Krueger", and the import added it a second time.
  // The roster holds the full name, the calendar the short form —
  // the candidate must still count as already there.
  const fredIcs = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:worlds-r1-13dec@cswdarts.co.uk",
    "DTSTART:20261213T190000Z",
    "DTEND:20261213T230000Z",
    "SUMMARY:World Darts Championship: Round 1, 7pm (Sky Sports)",
    "LOCATION:Alexandra Palace, London",
    "DESCRIPTION:Order of play: Gian van Veen v Fred Krueger. Best of 5 sets.",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const { start, end } = range("2026-12-13", "2026-12-13");
  const built = buildCalendarFixtures(
    parseIcs(fredIcs),
    ["Gian van Veen", "Frederick Krueger"],
    start,
    end,
    NOW,
  );
  expect(built.fixtures).toHaveLength(1);
  expect(built.fixtures[0]?.player_b).toBe("Fred Krueger");
  const existing = [
    { player_a: "Gian van Veen", player_b: "Frederick Krueger", tournament: "World Darts Championship", starts_at: "2026-12-12T02:30:00.000Z" },
  ];
  const { missing, alreadyThere } = splitMissingFixtures(built.fixtures, existing);
  expect(alreadyThere).toBe(1);
  expect(missing).toHaveLength(0);
});

test("same pair far apart, or in another tournament, is a different fixture", () => {
  const { start, end } = range("2026-12-11", "2026-12-12");
  const built = buildCalendarFixtures(parseIcs(SAMPLE_ICS), ROSTER, start, end, NOW);
  const farAway = [
    { player_a: "Luke Littler", player_b: "Michael van Gerwen", tournament: "World Darts Championship", starts_at: "2026-12-21T19:00:00.000Z" },
  ];
  expect(splitMissingFixtures(built.fixtures, farAway).alreadyThere).toBe(0);
  const otherTournament = [
    { player_a: "Luke Littler", player_b: "Michael van Gerwen", tournament: "Grand Slam of Darts", starts_at: "2026-12-11T19:00:00.000Z" },
  ];
  expect(splitMissingFixtures(built.fixtures, otherTournament).alreadyThere).toBe(0);
});

test("PDC tournament spelling matches the API spelling", () => {
  const { start, end } = range("2026-12-11", "2026-12-12");
  const built = buildCalendarFixtures(parseIcs(SAMPLE_ICS), ROSTER, start, end, NOW);
  // The stored row came from the calendar under its "PDC ..." name;
  // the candidate says "World Darts Championship" — same tournament.
  const existing = [
    { player_a: "Luke Littler", player_b: "Michael van Gerwen", tournament: "PDC World Darts Championship", starts_at: "2026-12-11T19:00:00.000Z" },
  ];
  const { missing, alreadyThere } = splitMissingFixtures(built.fixtures, existing);
  expect(alreadyThere).toBe(1);
  expect(missing).toHaveLength(2);
});

test("imported fixtures are stored under the canonical tournament name", () => {
  const pdcIcs = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:pdc-worlds-11dec@cswdarts.co.uk",
    "DTSTART:20261211T190000Z",
    "DTEND:20261211T230000Z",
    "SUMMARY:PDC World Darts Championship: Round 1, 7pm (Sky Sports)",
    "LOCATION:Alexandra Palace, London",
    "DESCRIPTION:Order of play: Luke Littler v Michael van Gerwen. Best of 5 sets.",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const { start, end } = range("2026-12-11", "2026-12-11");
  const built = buildCalendarFixtures(parseIcs(pdcIcs), ROSTER, start, end, NOW);
  expect(built.fixtures).toHaveLength(1);
  expect(built.fixtures[0]?.tournament).toBe("World Darts Championship");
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
