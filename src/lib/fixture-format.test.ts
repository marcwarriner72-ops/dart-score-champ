import { expect, test } from "vitest";
import { tournamentFormat } from "./fixture-format";

test("World Championship imports use sets", () => {
  expect(tournamentFormat("World Championship")).toBe("sets");
  expect(tournamentFormat("PDC World Darts Championship 2026")).toBe("sets");
});
test("World Grand Prix imports use sets", () => {
  expect(tournamentFormat("World Grand Prix")).toBe("sets");
});
test("other and unnamed imports default to legs", () => {
  for (const name of ["Grand Slam of Darts", "Premier League Darts", "World Matchplay", "World Series of Darts Finals", "Custom Cup", ""]) {
    expect(tournamentFormat(name)).toBe("legs");
  }
});