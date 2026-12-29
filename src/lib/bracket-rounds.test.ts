import { expect, test } from "vitest";
import {
  bracketSlotId,
  bracketSlotOf,
  feederWinner,
  knownBracketPairing,
  nextRoundLabel,
  placeholderSideName,
  roundKey,
  sessionMatchStart,
  type BracketMatch,
} from "./darts-sync.server";

const feeder = (over: Partial<BracketMatch>): BracketMatch => ({
  id: "x",
  player_a: "Luke Littler",
  player_b: "Scott Williams",
  tournament: "World Darts Championship",
  round: "Third round",
  starts_at: "2026-12-27T21:15:00.000Z",
  status: "upcoming",
  score_a: null,
  score_b: null,
  format: "sets",
  country: "GB",
  session: "Evening",
  match_label: null,
  external_event_id: null,
  starts_at_manual: true,
  archived: false,
  ...over,
});

test("round progression reaches the Final and stops", () => {
  expect(nextRoundLabel("Third round")).toBe("Fourth round");
  expect(nextRoundLabel("Fourth round")).toBe("Quarter-finals");
  expect(nextRoundLabel("Quarter-finals")).toBe("Semi-finals");
  expect(nextRoundLabel("Semi-finals")).toBe("Final");
  expect(nextRoundLabel("Final")).toBeNull();
  expect(nextRoundLabel("Group stage")).toBeNull();
  expect(roundKey("Quarter-finals")).toBe("quarter-finals");
});

test("bracket slot stamps round-trip and ignore other rounds", () => {
  expect(bracketSlotOf(bracketSlotId("Third round", 7), "Third round")).toBe(7);
  expect(bracketSlotOf(bracketSlotId("Third round", 7), "Fourth round")).toBeNull();
  expect(bracketSlotOf("datasportsapi:123", "Third round")).toBeNull();
  expect(bracketSlotOf(null, "Third round")).toBeNull();
});

test("placeholder sides name the pairing, then the winner", () => {
  expect(placeholderSideName(feeder({}))).toBe("Winner of Luke Littler v Scott Williams");
  const done = feeder({ status: "finished", score_a: 4, score_b: 1 });
  expect(feederWinner(done)).toBe("Luke Littler");
  expect(placeholderSideName(done)).toBe("Winner: Luke Littler");
  // Level or unfinished scores never name a winner.
  expect(feederWinner(feeder({ status: "finished", score_a: 3, score_b: 3 }))).toBeNull();
  expect(feederWinner(feeder({ score_a: 4, score_b: 1 }))).toBeNull();
});

test("both players known is the unlock trigger, one is not", () => {
  const doneA = feeder({ status: "finished", score_a: 4, score_b: 1 });
  const doneB = feeder({
    player_a: "Cor Dekker",
    player_b: "Kevin Doets",
    status: "finished",
    score_a: 4,
    score_b: 2,
  });
  expect(knownBracketPairing(doneA, doneB)).toEqual(["Luke Littler", "Cor Dekker"]);
  expect(knownBracketPairing(doneA, feeder({}))).toBeNull();
  expect(knownBracketPairing(feeder({}), doneB)).toBeNull();
});

test("session stagger follows the app pattern", () => {
  const afternoon = new Date("2026-12-30T12:30:00.000Z");
  expect(sessionMatchStart(afternoon, 0, 3, "Fourth round").toISOString()).toBe("2026-12-30T12:40:00.000Z");
  expect(sessionMatchStart(afternoon, 2, 3, "Fourth round").toISOString()).toBe("2026-12-30T14:40:00.000Z");
  const evening = new Date("2026-12-29T19:00:00.000Z");
  expect(sessionMatchStart(evening, 0, 2, "Fourth round").toISOString()).toBe("2026-12-29T19:15:00.000Z");
  expect(sessionMatchStart(evening, 1, 2, "Fourth round").toISOString()).toBe("2026-12-29T20:15:00.000Z");
  const final = new Date("2027-01-03T20:00:00.000Z");
  expect(sessionMatchStart(final, 0, 1, "Final").toISOString()).toBe("2027-01-03T20:00:00.000Z");
});
