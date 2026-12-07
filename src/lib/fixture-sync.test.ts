import { expect, test } from "vitest";
import { canonicalTournamentName, fixtureDates, fixtureKey, fixturePairKey, fixtureSweepDates, isSameFixture, mapFixture, normalizeTournament, playerFirstName, playerMatchKey, playerSurname, playersMatch, resolvePlayerName, resumeSweepDates, selectFixtureDates } from "./fixture-sync";

const now = new Date("2026-11-20T20:35:00Z");
function event(overrides: Record<string, unknown> = {}) {
  return { id: 1174676, sport: "darts", startTime: "2026-11-21T19:15:00Z", status: { type: "notstarted" }, home: { name: "Gian Van Veen" }, away: { name: "Nathan Aspinall" }, league: { name: "Grand Slam of Darts" }, round: { name: "Quarterfinals" }, ...overrides };
}
test("maps player 1, player 2, date/time, tournament and round into existing fields", () => {
  expect(mapFixture(event(), ["Gian van Veen"], [], now)).toEqual({ player_a: "Gian van Veen", player_b: "Nathan Aspinall", starts_at: "2026-11-21T19:15:00.000Z", tournament: "Grand Slam of Darts", round: "Quarterfinals", format: "legs", country: "GB", session: "Evening", external_event_id: "datasportsapi:1174676" });
});
test("duplicate key uses UTC date plus both players, ignoring changed time and reversed sides", () => {
  const first = { player_a: "Gian van Veen", player_b: "Nathan Aspinall", starts_at: "2026-11-21T19:15:00Z" };
  expect(fixtureKey(first)).toBe(fixtureKey({ player_a: "NATHAN ASPINALL", player_b: "Gian van Veen", starts_at: "2026-11-21T21:00:00Z" }));
  expect(fixtureKey(first)).not.toBe(fixtureKey({ ...first, starts_at: "2026-11-22T19:15:00Z" }));
});
test("tournament normalisation treats a PDC prefix as the same tournament", () => {
  expect(normalizeTournament("PDC World Darts Championship")).toBe("world darts championship");
  expect(normalizeTournament("World Darts Championship")).toBe("world darts championship");
  expect(normalizeTournament("  PDC   World Grand Prix ")).toBe("world grand prix");
  expect(normalizeTournament("Grand Slam of Darts")).not.toBe(normalizeTournament("World Darts Championship"));
  expect(normalizeTournament(null)).toBe("");
});
test("canonical tournament name stores the API spelling", () => {
  expect(canonicalTournamentName("PDC World Darts Championship")).toBe("World Darts Championship");
  expect(canonicalTournamentName("World Championship")).toBe("World Darts Championship");
  expect(canonicalTournamentName("PDC World Grand Prix")).toBe("World Grand Prix");
  expect(canonicalTournamentName("Friendly")).toBe("Friendly");
});
test("windowed matching recognises the 6 fixtures duplicated on 6 Dec 2026", () => {
  // API rows (stored by the provider sync, staggered past midnight)
  // vs calendar rows (real dates) — the import added the calendar
  // rows a second time because the old date-exact match missed them.
  const pairs: [string, string, string, string][] = [
    ["Joe Cullen", "Tommy Morris", "2026-12-12T06:15:00Z", "2026-12-11T19:00:00Z"],
    ["Max Hopp", "Greg Ritchie", "2026-12-12T14:30:00Z", "2026-12-11T19:25:00Z"],
    ["Luke Littler", "Christian Kist", "2026-12-12T13:00:00Z", "2026-12-11T19:50:00Z"],
    ["Jeffrey de Graaf", "David Fidler", "2026-12-12T05:30:00Z", "2026-12-11T20:15:00Z"],
    ["Cameron Menzies", "Jack Drayton", "2026-12-11T20:30:00Z", "2026-12-12T12:55:00Z"],
    ["Callan Rydz", "Kaya Baysal", "2026-12-11T19:45:00Z", "2026-12-12T13:20:00Z"],
  ];
  for (const [a, b, apiAt, calAt] of pairs) {
    const existing = { player_a: a, player_b: b, tournament: "World Darts Championship", starts_at: apiAt };
    const candidate = { player_a: b, player_b: a, tournament: "PDC World Darts Championship", starts_at: calAt };
    expect(isSameFixture(existing, candidate)).toBe(true);
    expect(fixturePairKey(existing)).toBe(fixturePairKey(candidate));
  }
});
test("name variants match: Fred is Frederick Krueger (the 7 Dec 2026 duplicate)", () => {
  // Calendar row "Gian van Veen vs Fred Krueger", 13 Dec 19:50, vs
  // API row "Gian van Veen vs Frederick Krueger", 12 Dec 02:30 —
  // the 0020 windowed match missed it because "Fred" != "Frederick"
  // as written, and the import added it a second time.
  const existing = { player_a: "Gian van Veen", player_b: "Frederick Krueger", tournament: "World Darts Championship", starts_at: "2026-12-12T02:30:00Z" };
  const candidate = { player_a: "Fred Krueger", player_b: "Gian van Veen", tournament: "World Darts Championship", starts_at: "2026-12-13T19:50:00Z" };
  expect(isSameFixture(existing, candidate)).toBe(true);
  expect(playersMatch("Fred Krueger", "Frederick Krueger")).toBe(true);
  expect(playerMatchKey("Fred Krueger")).toBe(playerMatchKey("Frederick Krueger"));
  expect(fixturePairKey(existing)).toBe(fixturePairKey(candidate));
});
test("short forms, initials and multi-word surnames match; accents are ignored", () => {
  expect(playersMatch("Chris Dobey", "Christopher Dobey")).toBe(true);
  expect(playersMatch("Rob Cross", "Robert Cross")).toBe(true);
  expect(playersMatch("Krueger F.", "Frederick Krueger")).toBe(true);
  expect(playersMatch("Michael van Gerwen", "M. van Gerwen")).toBe(true);
  expect(playersMatch("Gian van Veen", "Gian Van Veen")).toBe(true);
  expect(playersMatch("Jeffrey de Graaf", "Jeff de Graaf")).toBe(true);
  expect(playersMatch("Daniel Östlund", "Daniel Ostlund")).toBe(true);
  expect(playersMatch("Krueger, Fred", "Frederick Krueger")).toBe(true);
  expect(playerSurname("Gian van Veen")).toBe("vanveen");
  expect(playerSurname("Dimitri Van den Bergh")).toBe("vandenbergh");
  expect(playerSurname("Jeffrey de Graaf")).toBe("degraaf");
  expect(playerFirstName("Gian van Veen")).toBe("gian");
  expect(playerFirstName("Krueger F.")).toBe("f");
  expect(playerFirstName("van Veen")).toBe("");
});
test("same surname and first initial, different first name, is a different player", () => {
  // The safer behaviour, chosen deliberately: surname + first
  // initial alone would merge Michael Smith and Matthew Smith.
  // "Michael" is not a prefix of "Matthew", so they stay apart —
  // while "Fred" is a prefix of "Frederick", so that pair matches.
  // (A diminutive that is not a prefix — "Mike" vs "Michael",
  // "Dave" vs "David" — still misses; no alias table is kept.)
  expect(playersMatch("Michael Smith", "Matthew Smith")).toBe(false);
  expect(playersMatch("Gary Anderson", "Gareth Anderson")).toBe(false);
  expect(playersMatch("Mike Smith", "Michael Smith")).toBe(false);
  const base = { player_a: "Michael Smith", player_b: "Gary Anderson", tournament: "World Darts Championship", starts_at: "2026-12-11T19:00:00Z" };
  expect(isSameFixture(base, { ...base, player_a: "Matthew Smith" })).toBe(false);
});
test("windowed matching does not match a rematch, another tournament, or a far-apart date", () => {
  const base = { player_a: "Luke Littler", player_b: "Michael van Gerwen", tournament: "World Darts Championship", starts_at: "2026-12-11T19:00:00Z" };
  // Same pair, same tournament, exactly 3 days later: still the same match window.
  expect(isSameFixture(base, { ...base, starts_at: "2026-12-14T19:00:00Z" })).toBe(true);
  // One minute past the window: a different fixture.
  expect(isSameFixture(base, { ...base, starts_at: "2026-12-14T19:00:01Z" })).toBe(false);
  // Same pair in another tournament: a different fixture.
  expect(isSameFixture(base, { ...base, tournament: "Grand Slam of Darts" })).toBe(false);
  // Different pair, same tournament and time: a different fixture.
  expect(isSameFixture(base, { ...base, player_b: "Gary Anderson" })).toBe(false);
});
test("only imports upcoming PDC fixtures with two known participants", () => {
  expect(mapFixture(event({ league: { name: "Modus Super Series" } }), [], [], now)).toBeNull();
  expect(mapFixture(event({ status: { type: "finished" } }), [], [], now)).toBeNull();
  expect(mapFixture(event({ startTime: "2026-11-20T19:00:00Z" }), [], [], now)).toBeNull();
  expect(mapFixture(event({ away: null }), [], [], now)).toBeNull();
  expect(mapFixture(event({ away: { name: "TBC" } }), [], [], now)).toBeNull();
});
test("preserves existing tournament naming and sets scoring for World Championship", () => {
  const match = mapFixture(event({ league: { name: "World Championship" } }), [], ["World Darts Championship"], now);
  expect(match?.tournament).toBe("World Darts Championship");
  expect(match?.format).toBe("sets");
});
test("accepts the provider's Players Championship name as the Finals", () => {
  const match = mapFixture(event({ league: { name: "PDC Players Championship" } }), [], ["Players Championship Finals"], now);
  expect(match?.tournament).toBe("Players Championship Finals");
  expect(match?.format).toBe("legs");
});
test("resolves surname-first abbreviations to unique full roster names", () => {
  const roster = ["Christian Kist", "Maik Kuivenhoven", "Darryl Pilgrim", "Robert Owen"];
  expect(resolvePlayerName("Kist C.", roster)).toBe("Christian Kist");
  expect(resolvePlayerName("Kuivenhoven M.", roster)).toBe("Maik Kuivenhoven");
  expect(resolvePlayerName("Pilgrim D.", roster)).toBe("Darryl Pilgrim");
  expect(resolvePlayerName("Owen R.", roster)).toBe("Robert Owen");
  expect(mapFixture(event({ home: { name: "Kist C." } }), roster, [], now)?.player_a).toBe("Christian Kist");
});
test("does not guess when an abbreviated roster name is ambiguous", () => {
  expect(resolvePlayerName("Smith M.", ["Michael Smith", "Matthew Smith"])).toBe("Smith M.");
});
test("looks ahead seven UTC dates starting today", () => {
  expect(fixtureDates(now)).toEqual(["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]);
});
test("full sweep covers thirty UTC dates starting today", () => {
  const sweep = fixtureSweepDates(now);
  expect(sweep).toHaveLength(30);
  expect(sweep[0]).toBe("2026-11-20");
  expect(sweep[29]).toBe("2026-12-19");
});
test("sweeps only when the far window is empty and not swept recently", () => {
  // Nothing beyond the routine window: a new draw may be out there.
  expect(selectFixtureDates(now, [], null).mode).toBe("sweep");
  expect(selectFixtureDates(now, [], null).dates).toHaveLength(30);
  // Swept an hour ago: wait, even though the far window is empty.
  expect(selectFixtureDates(now, [], new Date("2026-11-20T19:35:00Z")).mode).toBe("routine");
  // Swept three days ago: due again.
  expect(selectFixtureDates(now, [], new Date("2026-11-17T20:35:00Z")).mode).toBe("sweep");
  // A match already sits in the far window: routine is enough.
  expect(selectFixtureDates(now, ["2026-12-05"], null).mode).toBe("routine");
  expect(selectFixtureDates(now, ["2026-12-05"], null).dates).toHaveLength(7);
});
test("a failed sweep attempt counts the same as a successful one — no re-burst every run", () => {
  // The caller passes the last sweep ATTEMPT (success or failure) as
  // lastSweepAt; a failed attempt an hour ago still waits out the
  // 48-hour gap instead of firing another 30-request burst.
  expect(selectFixtureDates(now, [], new Date("2026-11-20T19:35:00Z")).mode).toBe("routine");
});
test("a resumed sweep skips the dates a failed attempt already imported", () => {
  const sweep = fixtureSweepDates(now);
  // Failed after 7 calls (the 6 Dec 2026 burst): resume from date 8.
  const resumed = resumeSweepDates(sweep, 7);
  expect(resumed).toHaveLength(23);
  expect(resumed[0]).toBe("2026-11-27");
  expect(resumed[22]).toBe("2026-12-19");
  // Nothing completed yet: the whole sweep. Overshoot: nothing left.
  expect(resumeSweepDates(sweep, 0)).toHaveLength(30);
  expect(resumeSweepDates(sweep, 30)).toHaveLength(0);
  expect(resumeSweepDates(sweep, 99)).toHaveLength(0);
  expect(resumeSweepDates(sweep, -3)).toHaveLength(30);
});