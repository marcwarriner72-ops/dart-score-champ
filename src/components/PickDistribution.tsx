import type { Match, Prediction } from "@/lib/league";

const surname = (n: string) => n.split(" ").pop() ?? n;
const short = (n: string) =>
  n.replace(" Allah Warriner", "").replace("Board Bomber ", "").replace("JOSH", "Josh");

/**
 * Suggestion 34: pick distribution, shown ONLY once a match has locked
 * (starts_at passed). Before lock it renders counts only — never which
 * side anyone backed — so rivals' picks stay hidden until throw-off.
 */
export function PickDistribution({
  match,
  picks,
  profiles,
}: {
  match: Match;
  picks: Prediction[];
  profiles: { id: string; display_name: string | null }[];
}) {
  const locked = new Date(match.starts_at).getTime() <= Date.now();
  if (!locked) {
    return (
      <p className="mt-1 text-xs text-muted-foreground">
        🔒 {picks.length} pick{picks.length === 1 ? "" : "s"} in — split revealed at throw-off.
      </p>
    );
  }
  if (picks.length === 0)
    return <p className="mt-1 text-xs text-muted-foreground">No picks in for this one.</p>;

  const nameOf = (id: string) => short(profiles.find((p) => p.id === id)?.display_name ?? "Player");
  const forA = picks.filter((p) => p.predicted_winner === "a");
  const forB = picks.filter((p) => p.predicted_winner === "b");
  const [majority, minority] = forA.length >= forB.length ? [forA, forB] : [forB, forA];
  const majorityName = majority === forA ? match.player_a : match.player_b;
  const minorityName = minority === forA ? match.player_a : match.player_b;
  const headline =
    minority.length === 0
      ? `All ${picks.length} backed ${surname(majorityName)} — clean sweep!`
      : minority.length === 1
        ? `${majority.length} of ${picks.length} backed ${surname(majorityName)} — only ${nameOf(minority[0].user_id)} went ${surname(minorityName)} 🐺`
        : `${majority.length} of ${picks.length} backed ${surname(majorityName)} · ${minority.length} went ${surname(minorityName)}`;

  const scoreCounts = new Map<string, number>();
  for (const p of picks) {
    const k = `${p.score_a}–${p.score_b}`;
    scoreCounts.set(k, (scoreCounts.get(k) ?? 0) + 1);
  }
  const scores = [...scoreCounts.entries()].sort((a, b) => b[1] - a[1]);
  const guesses = picks.map((p) => p.guess_180s).filter((g): g is number => g != null).sort((a, b) => a - b);
  const median = guesses.length ? guesses[Math.floor(guesses.length / 2)] : null;

  return (
    <div className="mt-2">
      <p className="text-xs font-bold text-amber-200">{headline}</p>
      <div
        className="mt-1.5 flex h-2.5 overflow-hidden rounded-full bg-slate-800"
        role="img"
        aria-label={`${forA.length} backed ${match.player_a}, ${forB.length} backed ${match.player_b}`}
      >
        <div className="bg-emerald-500" style={{ width: `${(forA.length / picks.length) * 100}%` }} />
        <div className="bg-sky-500" style={{ width: `${(forB.length / picks.length) * 100}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
        <span className="text-emerald-400">{surname(match.player_a)} {forA.length}</span>
        <span className="text-sky-400">{forB.length} {surname(match.player_b)}</span>
      </div>
      <p className="mt-1.5 text-[11px] text-muted-foreground">
        Scores called: {scores.map(([s, c]) => `${s}${c > 1 ? ` ×${c}` : ""}`).join(" · ")}
        {median != null && (
          <> · 180s guesses {guesses[0]}–{guesses[guesses.length - 1]} (middle {median})</>
        )}
      </p>
    </div>
  );
}
