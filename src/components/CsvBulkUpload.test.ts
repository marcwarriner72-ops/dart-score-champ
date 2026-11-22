import { test, expect } from "vitest";
import { parseFixtureCsv } from "./CsvBulkUpload";
test("maps the official CSV columns", () => {
  const r = parseFixtureCsv(
    "Date,Session,Scheduled Start Time,Round,Match Label,Player 1,Player 2\n2026-11-20,Evening,19:30,Quarter-Final,QF 1,Luke Littler,Michael Smith\n",
    { tournament: "World Series of Darts Finals", format: "legs" },
  );
  expect(r.rows[0]).toMatchObject({
    player_a: "Luke Littler", player_b: "Michael Smith", tournament: "World Series of Darts Finals",
    session: "Evening", round: "Quarter-Final", match_label: "QF 1", format: "legs",
  });
  expect(r.rows[0]?.starts_at).toContain("2026-11-20");
});

const header = "Date,Player 1,Player 2,Tournament,scored_in\n";
test("CSV detects each tournament format in a mixed upload", () => {
  const result = parseFixtureCsv(header +
    "2026-11-22,Luke Littler,Michael Smith,Grand Slam of Darts,\n" +
    "2026-12-20,Luke Littler,Michael Smith,World Championship,\n" +
    "2026-12-21,Luke Littler,Michael Smith,World Grand Prix,\n");
  expect(result.rows.map((r) => r.format)).toEqual(["legs", "sets", "sets"]);
});
test("CSV with no tournament or format defaults to legs", () => {
  expect(parseFixtureCsv(header + "2026-11-22,A,B,,\n").rows[0]?.format).toBe("legs");
});
test("explicit CSV format wins over tournament detection and manual choice", () => {
  const result = parseFixtureCsv(header + "2026-11-22,A,B,World Championship,Legs\n", { format: "sets" });
  expect(result.rows[0]?.format).toBe("legs");
});
test("manual upload format can override tournament detection", () => {
  expect(parseFixtureCsv(header + "2026-11-22,A,B,Grand Slam of Darts,\n", { format: "sets" }).rows[0]?.format).toBe("sets");
});
test("invalid CSV formats are skipped rather than silently converted to sets", () => {
  const result = parseFixtureCsv(header + "2026-11-22,A,B,Grand Slam of Darts,Points\n");
  expect(result.rows).toHaveLength(0);
  expect(result.errors).toContain("Row 2 skipped: format must be Legs or Sets");
});
