import { useMemo } from "react";
import { predictionPoints, useMatches, useProfiles, useVisiblePredictions } from "@/lib/league";

const short = (n: string) =>
  n.replace(" Allah Warriner", "").replace("Board Bomber ", "").replace("JOSH", "Josh");
const surname = (n: string) => n.split(" ").pop() ?? n;

/**
 * Suggestion 39: Hall of Fame / Shame — auto-picked from finished matches
 * in the selected tournament. Live computed, nothing hardcoded.
 */
export function HallOfFame({ tournament }: { tournament: string }) {
  const { data: matches = [] } = useMatches();
  const { data: preds = [] } = useVisiblePredictions();
  const { data: profiles = [] } = useProfiles();

  const entries = useMemo(() => {
    const finished = matches
      .filter((m) => (m.tournament || "Other") === tournament && m.status === "finished" && m.score_a != null && m.score_b != null)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const byId = new Map(finished.map((m) => [m.id, m]));
    const graded = preds.filter((p) => byId.has(p.match_id));
    const nameOf = (id: string) =>
      short((profiles as { id: string; display_name: string | null }[]).find((p) => p.id === id)?.display_name ?? "Player");
    const winnerOf = (m: (typeof finished)[number]) => (m.score_a! > m.score_b! ? "a" : "b");
    const label = (m: (typeof finished)[number]) =>
      `${surname(m.player_a)} ${m.score_a}–${m.score_b} ${surname(m.player_b)}`;
    const out: { icon: string; title: string; detail: string }[] = [];

    // Lone-wolf exact scores: only player to call the exact score.
    const loneExact: string[] = [];
    for (const m of finished) {
      const mp = graded.filter((p) => p.match_id === m.id);
      const exacts = mp.filter(
        (p) => p.predicted_winner === winnerOf(m) && p.score_a === m.score_a && p.score_b === m.score_b,
      );
      if (exacts.length === 1) loneExact.push(`${nameOf(exacts[0].user_id)} — ${label(m)}`);
    }
    if (loneExact.length)
      out.push({
        icon: "🐺", title: `Lone-wolf exacts (${loneExact.length})`,
        detail: `Latest: ${loneExact[loneExact.length - 1]}`,
      });

    // Max 8s.
    const max8 = graded.filter((p) => predictionPoints(byId.get(p.match_id)!, p) === 8);
    if (max8.length) {
      const counts = new Map<string, number>();
      for (const p of max8) counts.set(p.user_id, (counts.get(p.user_id) ?? 0) + 1);
      const latest = max8[max8.length - 1];
      out.push({
        icon: "🎯", title: `Max 8s (${max8.length})`,
        detail: `${[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id, c]) => `${nameOf(id)} ×${c}`).join(" · ")} — latest ${nameOf(latest.user_id)}, ${label(byId.get(latest.match_id)!)}`,
      });
    }

    // Biggest upset called: smallest share backed the actual winner, and got it.
    let upset: { share: number; text: string } | null = null;
    for (const m of finished) {
      const mp = graded.filter((p) => p.match_id === m.id);
      if (mp.length < 3) continue;
      const right = mp.filter((p) => p.predicted_winner === winnerOf(m));
      if (right.length === 0 || right.length >= mp.length) continue;
      const share = right.length / mp.length;
      if (!upset || share < upset.share)
        upset = {
          share,
          text: `${right.map((p) => nameOf(p.user_id)).join(" & ")} alone called ${label(m)} (${right.length} of ${mp.length})`,
        };
    }
    if (upset) out.push({ icon: "💥", title: "Biggest upset called", detail: upset.text });

    // Biggest 180s total nailed.
    const nailed = graded
      .filter((p) => p.guess_180s != null && p.guess_180s === byId.get(p.match_id)!.total_180s)
      .sort((a, b) => (b.guess_180s ?? 0) - (a.guess_180s ?? 0));
    if (nailed.length)
      out.push({
        icon: "👁️", title: "180 Eye of the tournament",
        detail: `${nameOf(nailed[0].user_id)} nailed ${nailed[0].guess_180s}×180s in ${label(byId.get(nailed[0].match_id)!)}`,
      });

    // Hall of Shame: furthest score out; backed a player who got whitewashed.
    const worst = [...graded].sort((a, b) => {
      const d = (p: typeof a) => {
        const m = byId.get(p.match_id)!;
        return Math.abs(p.score_a - m.score_a!) + Math.abs(p.score_b - m.score_b!);
      };
      return d(b) - d(a);
    })[0];
    if (worst) {
      const m = byId.get(worst.match_id)!;
      out.push({
        icon: "🤡", title: "Hall of Shame — furthest out",
        detail: `${nameOf(worst.user_id)} called ${worst.score_a}–${worst.score_b}, it finished ${label(m)}`,
      });
    }
    const whitewash = graded.find((p) => {
      const m = byId.get(p.match_id)!;
      const backedScore = p.predicted_winner === "a" ? m.score_a! : m.score_b!;
      return backedScore === 0 && p.predicted_winner !== winnerOf(m);
    });
    if (whitewash)
      out.push({
        icon: "🥄", title: "Backed a whitewash victim",
        detail: `${nameOf(whitewash.user_id)} backed the loser in ${label(byId.get(whitewash.match_id)!)} — not a set won`,
      });

    return out;
  }, [matches, preds, profiles, tournament]);

  if (entries.length === 0) return null;
  return (
    <section className="mb-4 border-2 border-amber-400/50 bg-card p-3" aria-label="Hall of Fame and Shame">
      <h2 className="mb-2 font-display text-xl">🏛️ Hall of Fame &amp; Shame</h2>
      <ul className="space-y-2">
        {entries.map((e) => (
          <li key={e.title} className="rounded-lg bg-secondary/50 px-3 py-2">
            <p className="text-sm font-bold">{e.icon} {e.title}</p>
            <p className="text-xs text-muted-foreground">{e.detail}</p>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-muted-foreground">Auto-picked from finished matches — updates itself after every result.</p>
    </section>
  );
}
