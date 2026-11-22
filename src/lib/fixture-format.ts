export type FixtureFormat = "legs" | "sets";

/** PDC sets events; other and unnamed competitions default to legs. */
export function tournamentFormat(tournament?: string | null): FixtureFormat {
  return /\bworld\s+(?:darts\s+)?championship\b|\bworld\s+grand\s+prix\b/i.test(tournament ?? "")
    ? "sets"
    : "legs";
}