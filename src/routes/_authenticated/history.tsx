import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ChevronDown, Crown, Flame, Target, Trophy } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { HallOfFame } from "@/components/HallOfFame";
import {
  bonus180s,
  predictionPoints,
  useMatches,
  useProfiles,
  useTournamentLeaderboard,
  useTournaments,
  useVisiblePredictions,
  type Match,
} from "@/lib/league";

export const Route = createFileRoute("/_authenticated/history")({
  head: () => ({
    meta: [
      { title: "Season Story · Darts Predictor League" },
      { name: "description", content: "Day-by-day points, daily winners, exact scores and past champions." },
    ],
  }),
  component: HistoryPage,
});

const COLOURS = ["#22c55e", "#f59e0b", "#38bdf8", "#f472b6", "#a78bfa", "#facc15"];
const shortName = (n: string) =>
  n.replace(" Allah Warriner", "").replace("Board Bomber ", "").replace("JOSH", "Josh");
const dayKey = (m: Match) =>
  new Date(m.starts_at).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const dayLabel = (key: string) =>
  new Date(`${key}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

function HistoryPage() {
  const { data: matches = [], isLoading } = useMatches();
  const { data: predictions = [] } = useVisiblePredictions();
  const { data: profiles = [] } = useProfiles();
  const { data: tournaments = [] } = useTournaments();
  const { data: standings = [] } = useTournamentLeaderboard();
  const [picked, setPicked] = useState<string | null>(null);
  const [showDays, setShowDays] = useState(false);
  const [openPast, setOpenPast] = useState<string | null>(null);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of profiles as { id: string; display_name: string | null }[])
      if (p.display_name) map.set(p.id, p.display_name);
    return map;
  }, [profiles]);

  const current =
    picked ?? tournaments.find((t) => t.is_active)?.tournament ?? tournaments[0]?.tournament ?? "";

  const story = useMemo(() => {
    const finished = matches
      .filter((m) => (m.tournament || "Other") === current && m.status === "finished" && m.score_a != null && m.score_b != null)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const byId = new Map(finished.map((m) => [m.id, m]));
    // Finished matches only — unstarted rivals' picks are never touched.
    const preds = predictions.filter((p) => byId.has(p.match_id));
    const playerIds = [...new Set(preds.map((p) => p.user_id))];
    const days = [...new Set(finished.map(dayKey))].sort();
    const perDay = days.map((key) => {
      const pts = new Map<string, number>(playerIds.map((id) => [id, 0]));
      for (const p of preds) {
        const m = byId.get(p.match_id)!;
        if (dayKey(m) === key) pts.set(p.user_id, (pts.get(p.user_id) ?? 0) + (predictionPoints(m, p) ?? 0));
      }
      return { key, pts };
    });
    const cumulative: { key: string; totals: Map<string, number> }[] = [];
    const running = new Map<string, number>(playerIds.map((id) => [id, 0]));
    for (const d of perDay) {
      for (const id of playerIds) running.set(id, (running.get(id) ?? 0) + (d.pts.get(id) ?? 0));
      cumulative.push({ key: d.key, totals: new Map(running) });
    }
    const stats = playerIds
      .map((id) => {
        let exact = 0, bonus = 0, max8 = 0, wins = 0;
        for (const p of preds.filter((x) => x.user_id === id)) {
          const m = byId.get(p.match_id)!;
          const actual = m.score_a! > m.score_b! ? "a" : "b";
          if (p.predicted_winner === actual) {
            wins++;
            if (p.score_a === m.score_a && p.score_b === m.score_b) exact++;
          }
          if (bonus180s(m, p) > 0) bonus++;
          if (predictionPoints(m, p) === 8) max8++;
        }
        const best = perDay.reduce(
          (b, d, i) => ((d.pts.get(id) ?? 0) > b.pts ? { pts: d.pts.get(id) ?? 0, day: i + 1 } : b),
          { pts: 0, day: 0 },
        );
        const dailyWins = perDay.filter((d) => {
          const top = Math.max(...playerIds.map((x) => d.pts.get(x) ?? 0));
          return top > 0 && (d.pts.get(id) ?? 0) === top;
        }).length;
        return { id, total: running.get(id) ?? 0, exact, bonus, max8, wins, best, dailyWins };
      })
      .sort((a, b) => b.total - a.total || b.exact - a.exact);
    return { finished, playerIds, perDay, cumulative, stats };
  }, [matches, predictions, current]);

  const colourOf = (id: string) => COLOURS[story.stats.findIndex((s) => s.id === id) % COLOURS.length];
  const maxTotal = Math.max(10, ...story.stats.map((s) => s.total));
  const W = 640, H = 220, PAD = 28;
  const point = (i: number, v: number) => {
    const x = story.cumulative.length <= 1 ? W / 2 : PAD + (i * (W - PAD * 2)) / (story.cumulative.length - 1);
    const y = H - PAD - (v / maxTotal) * (H - PAD * 2);
    return `${x},${y}`;
  };

  const completed = tournaments.filter((t) => !t.is_active && t.finished_count >= t.match_count && t.match_count > 1);
  const titles = new Map<string, number>();
  for (const t of completed) {
    const rows = standings.filter((s) => s.tournament === t.tournament).sort((a, b) => (b.points ?? 0) - (a.points ?? 0));
    if (rows[0]?.display_name) titles.set(rows[0].display_name, (titles.get(rows[0].display_name) ?? 0) + 1);
  }
  const leader = story.stats[0];
  const mostExact = [...story.stats].sort((a, b) => b.exact - a.exact)[0];
  const bestDay = [...story.stats].sort((a, b) => b.best.pts - a.best.pts)[0];

  return (
    <AppShell title="Season Story" subtitle="Day by day, who gained on who">
      {isLoading ? <p className="text-sm text-muted-foreground">Loading the story…</p> : null}

      <div className="mb-4 flex gap-2 overflow-x-auto pb-1" aria-label="Choose tournament">
        {tournaments.filter((t) => t.match_count > 1).map((t) => (
          <button
            key={t.tournament}
            type="button"
            onClick={() => setPicked(t.tournament)}
            className={`shrink-0 border-2 px-3 py-2 text-xs font-bold uppercase tracking-wide ${t.tournament === current ? "border-primary bg-primary text-primary-foreground" : "border-border bg-secondary text-secondary-foreground"}`}
          >
            {t.tournament.replace(" Darts Championship", " Worlds").replace(" of Darts", "")}
            {t.is_active ? " · live" : ""}
          </button>
        ))}
      </div>

      {leader ? (
        <section className="mb-4 grid grid-cols-3 gap-2 text-center">
          {[
            { icon: Crown, label: "Leading", value: `${shortName(names.get(leader.id) ?? "")} ${leader.total}` },
            { icon: Target, label: "Most exact", value: `${shortName(names.get(mostExact.id) ?? "")} ${mostExact.exact}` },
            { icon: Flame, label: "Best day", value: `${shortName(names.get(bestDay.id) ?? "")} ${bestDay.best.pts}` },
          ].map(({ icon: Icon, label, value }) => (
            <div key={label} className="border-2 border-border bg-card px-2 py-3">
              <Icon className="mx-auto mb-1 size-5 text-primary" />
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{label}</p>
              <p className="truncate font-display text-lg leading-tight">{value}</p>
            </div>
          ))}
        </section>
      ) : null}

      <section className="mb-4 border-2 border-border bg-card p-3">
        <h2 className="mb-2 font-display text-xl">The race so far</h2>
        {story.cumulative.length ? (
          <>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Cumulative points by day">
              {story.stats.map((s) => (
                <polyline
                  key={s.id}
                  fill="none"
                  stroke={colourOf(s.id)}
                  strokeWidth={s.id === leader?.id ? 4 : 2.5}
                  points={story.cumulative.map((c, i) => point(i, c.totals.get(s.id) ?? 0)).join(" ")}
                />
              ))}
            </svg>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs font-bold">
              {story.stats.map((s) => (
                <span key={s.id} style={{ color: colourOf(s.id) }}>
                  ● {shortName(names.get(s.id) ?? "")} {s.total}
                </span>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Day 1 to Day {story.cumulative.length} · {story.finished.length} matches graded · updates itself as results go in
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No finished matches yet.</p>
        )}
      </section>

      <section className="mb-4 border-2 border-border bg-card p-3">
        <h2 className="mb-2 font-display text-xl">Player stats</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[430px] text-sm">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-widest text-muted-foreground">
                <th className="py-1 pr-2">Player</th><th className="py-1 pr-2 text-right">Pts</th>
                <th className="py-1 pr-2 text-right">Exact</th><th className="py-1 pr-2 text-right">180 bonus</th>
                <th className="py-1 pr-2 text-right">Max 8s</th><th className="py-1 pr-2 text-right">Day wins</th>
                <th className="py-1 text-right">Best day</th>
              </tr>
            </thead>
            <tbody>
              {story.stats.map((s) => (
                <tr key={s.id} className="border-t border-border/60">
                  <td className="py-2 pr-2 font-bold" style={{ color: colourOf(s.id) }}>{shortName(names.get(s.id) ?? "")}</td>
                  <td className="py-2 pr-2 text-right font-display text-lg">{s.total}</td>
                  <td className="py-2 pr-2 text-right">{s.exact}</td>
                  <td className="py-2 pr-2 text-right">{s.bonus}</td>
                  <td className="py-2 pr-2 text-right">{s.max8}</td>
                  <td className="py-2 pr-2 text-right">{s.dailyWins}</td>
                  <td className="py-2 text-right">{s.best.pts} (Day {s.best.day})</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <HallOfFame tournament={current} />

      <section className="mb-4 border-2 border-border bg-card">
        <button type="button" onClick={() => setShowDays(!showDays)} className="flex w-full items-center justify-between p-3 text-left">
          <span className="font-display text-xl">Day by day</span>
          <ChevronDown className={`size-5 transition-transform ${showDays ? "rotate-180" : ""}`} />
        </button>
        {showDays ? (
          <div className="overflow-x-auto px-3 pb-3">
            <table className="w-full min-w-[430px] text-sm">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-widest text-muted-foreground">
                  <th className="py-1 pr-2">Day</th>
                  {story.stats.map((s) => (
                    <th key={s.id} className="py-1 pr-2 text-right">{shortName(names.get(s.id) ?? "")}</th>
                  ))}
                  <th className="py-1 text-right">Daily winner</th>
                </tr>
              </thead>
              <tbody>
                {story.perDay.map((d, i) => {
                  const top = Math.max(...story.playerIds.map((id) => d.pts.get(id) ?? 0));
                  const winners = story.stats.filter((s) => (d.pts.get(s.id) ?? 0) === top && top > 0);
                  return (
                    <tr key={d.key} className="border-t border-border/60">
                      <td className="whitespace-nowrap py-2 pr-2 font-bold">{i + 1} · {dayLabel(d.key)}</td>
                      {story.stats.map((s) => (
                        <td key={s.id} className={`py-2 pr-2 text-right ${(d.pts.get(s.id) ?? 0) === top ? "font-bold text-primary" : ""}`}>
                          {d.pts.get(s.id) ?? 0}
                        </td>
                      ))}
                      <td className="whitespace-nowrap py-2 text-right font-bold">
                        {winners.map((w) => shortName(names.get(w.id) ?? "")).join(" & ")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-muted-foreground">Running totals are on the chart above — tap a tournament at the top to replay a past one.</p>
          </div>
        ) : null}
      </section>

      <section className="border-2 border-border bg-card p-3">
        <h2 className="mb-1 flex items-center gap-2 font-display text-xl"><Trophy className="size-5 text-primary" /> Past champions</h2>
        <p className="mb-3 text-xs text-muted-foreground">
          Titles: {[...titles.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${shortName(n)} ${c}`).join(" · ") || "none yet"}
        </p>
        <div className="space-y-2">
          {completed.map((t) => {
            const rows = standings.filter((s) => s.tournament === t.tournament).sort((a, b) => (b.points ?? 0) - (a.points ?? 0));
            const open = openPast === t.tournament;
            return (
              <div key={t.tournament} className="border border-border/70">
                <button type="button" onClick={() => setOpenPast(open ? null : t.tournament)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold">{t.tournament}</span>
                    <span className="block text-xs text-muted-foreground">
                      🏆 {rows[0] ? `${shortName(rows[0].display_name ?? "")} — ${rows[0].points} pts` : "—"}
                    </span>
                  </span>
                  <ChevronDown className={`size-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
                </button>
                {open ? (
                  <ul className="border-t border-border/60 px-3 py-2 text-sm">
                    {rows.map((r, i) => (
                      <li key={r.user_id ?? i} className="flex justify-between py-0.5">
                        <span>{i + 1}. {shortName(r.display_name ?? "")}</span>
                        <span className="font-bold">{r.points} pts · {r.exact_hits} exact</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>
    </AppShell>
  );
}
