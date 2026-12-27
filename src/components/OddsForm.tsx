import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown } from "lucide-react";
import { getMatchOdds } from "@/lib/odds.functions";
import { isPlaceholderMatch, type Match } from "@/lib/league";
import { playersMatch } from "@/lib/fixture-sync";
import { PlayerFlag } from "@/components/PlayerFlag";

export type MatchOddsData = {
  prob_a: number;
  prob_b: number;
  frac_a: string;
  frac_b: string;
  favourite: "a" | "b";
  source: string;
  updated_at: string;
};

const surname = (n: string) => n.split(" ").slice(-1)[0] ?? n;
const shortName = (n: string) =>
  n.replace(" Allah Warriner", "").replace("Board Bomber ", "").replace("JOSH", "Josh");

/**
 * Odds for a set of fixtures, one shared server check cached 30 min.
 * Silent-fail: no data = empty map, UI shows "odds unavailable".
 */
export function useMatchOdds(matches: Match[]) {
  const fetchOdds = useServerFn(getMatchOdds);
  const fixtures = matches
    .filter((m) => !isPlaceholderMatch(m) && m.status !== "finished")
    .slice(0, 24)
    .map((m) => ({ id: m.id, player_a: m.player_a, player_b: m.player_b }));
  const key = fixtures.map((f) => f.id).join(",");
  return useQuery({
    queryKey: ["match-odds", key],
    enabled: fixtures.length > 0,
    staleTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      try {
        const r = await fetchOdds({ data: { fixtures } });
        return (r.odds ?? {}) as Record<string, MatchOddsData>;
      } catch {
        return {} as Record<string, MatchOddsData>;
      }
    },
  });
}

function updatedLabel(iso: string) {
  const t = new Date(iso);
  return Number.isFinite(t.getTime())
    ? t.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : "";
}

/**
 * Odds strip: fractional price + market chance per player, favourite
 * flagged. `myWinner` is the signed-in user's OWN pick only — rivals'
 * picks are never passed in before lock.
 */
export function OddsStrip({
  match,
  odds,
  myWinner,
  compact = false,
}: {
  match: Match;
  odds?: MatchOddsData;
  myWinner?: string | null;
  compact?: boolean;
}) {
  if (!odds) {
    return compact ? null : (
      <p className="mt-2 text-[11px] text-muted-foreground">📊 Odds unavailable for this one.</p>
    );
  }
  const favName = odds.favourite === "a" ? match.player_a : match.player_b;
  const myLine =
    myWinner === "a" || myWinner === "b"
      ? myWinner === odds.favourite
        ? "Your pick is the favourite ⭐"
        : "Your pick is the underdog 🐺"
      : null;
  const cell = (side: "a" | "b") => {
    const name = side === "a" ? match.player_a : match.player_b;
    const frac = side === "a" ? odds.frac_a : odds.frac_b;
    const prob = side === "a" ? odds.prob_a : odds.prob_b;
    const isFav = odds.favourite === side;
    return (
      <div
        className={`rounded-lg border px-2 py-1.5 text-center ${
          isFav ? "border-amber-400/50 bg-amber-400/10" : "border-slate-800 bg-slate-900/60"
        }`}
      >
        <p className="truncate text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
          {surname(name)}
          {isFav ? " ⭐" : ""}
        </p>
        <p className="font-display text-lg font-bold leading-tight tabular-nums">{frac}</p>
        <p className="text-[10px] tabular-nums text-muted-foreground">
          {Math.round(prob * 100)}% chance
        </p>
      </div>
    );
  };
  return (
    <div className={compact ? "mt-3" : "mt-3"}>
      <div className="grid grid-cols-2 gap-2">
        {cell("a")}
        {cell("b")}
      </div>
      <p className="mt-1.5 text-[11px] text-muted-foreground">
        📊 {surname(favName)} favourite
        {myLine ? ` · ${myLine}` : ""} · {odds.source} odds, updated{" "}
        {updatedLabel(odds.updated_at)}
      </p>
    </div>
  );
}

/**
 * Odds vs the lads — ONLY rendered after lock/reveal, when picks are
 * public anyway. Before lock this component is never given pick data.
 */
export function OddsVsLads({
  match,
  odds,
  picks,
  profiles,
}: {
  match: Match;
  odds?: MatchOddsData;
  picks: { user_id: string; predicted_winner: string }[];
  profiles: { id: string; display_name: string | null }[];
}) {
  const locked = new Date(match.starts_at).getTime() <= Date.now();
  if (!locked || !odds || picks.length === 0) return null;
  const favSide = odds.favourite;
  const favName = favSide === "a" ? match.player_a : match.player_b;
  const dogName = favSide === "a" ? match.player_b : match.player_a;
  const favFrac = favSide === "a" ? odds.frac_a : odds.frac_b;
  const withFav = picks.filter((p) => p.predicted_winner === favSide);
  const against = picks.filter((p) => p.predicted_winner !== favSide);
  const nameOf = (id: string) =>
    shortName(profiles.find((p) => p.id === id)?.display_name ?? "Player");
  const line =
    against.length === 0
      ? `📊 Odds v lads: all ${picks.length} sided with favourite ${surname(favName)} (${favFrac})`
      : withFav.length === 0
        ? `📊 Odds v lads: nobody backed favourite ${surname(favName)} (${favFrac}) — all on ${surname(dogName)}!`
        : against.length === 1
          ? `📊 Odds v lads: ${withFav.length} of ${picks.length} with favourite ${surname(favName)} (${favFrac}) — only ${nameOf(against[0].user_id)} went against the odds on ${surname(dogName)} 🐺`
          : `📊 Odds v lads: ${withFav.length} of ${picks.length} with favourite ${surname(favName)} (${favFrac}) · ${against.length} against the odds`;
  return <p className="mt-1.5 text-[11px] font-semibold text-sky-200">{line}</p>;
}

type FormLine = {
  results: { label: string; won: boolean; when: string }[];
  wins: number;
  played: number;
  /** Average TOTAL 180s (both players) in this player's recorded matches. */
  avgTotal180s: number | null;
};

function formFor(player: string, all: Match[], excludeId: string): FormLine {
  const mine = all
    .filter(
      (m) =>
        m.id !== excludeId &&
        m.score_a != null &&
        m.score_b != null &&
        (playersMatch(m.player_a, player) || playersMatch(m.player_b, player)),
    )
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at));
  const last5 = mine.slice(0, 5);
  const results = last5.map((m) => {
    const isA = playersMatch(m.player_a, player);
    const mineScore = isA ? m.score_a! : m.score_b!;
    const oppScore = isA ? m.score_b! : m.score_a!;
    const opp = isA ? m.player_b : m.player_a;
    return {
      label: `${mineScore > oppScore ? "W" : "L"} ${mineScore}–${oppScore} v ${surname(opp)}`,
      won: mineScore > oppScore,
      when: new Date(m.starts_at).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
      }),
    };
  });
  const with180s = mine.filter((m) => m.total_180s != null);
  return {
    results,
    wins: results.filter((r) => r.won).length,
    played: results.length,
    avgTotal180s:
      with180s.length > 0
        ? with180s.reduce((s, m) => s + (m.total_180s ?? 0), 0) / with180s.length
        : null,
  };
}

function FormColumn({ player, form }: { player: string; form: FormLine }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-xs font-bold">
        <PlayerFlag name={player} /> {player}
      </p>
      {form.played === 0 ? (
        <p className="mt-1 text-[11px] text-muted-foreground">No recorded results in the app yet.</p>
      ) : (
        <>
          <p className="mt-1 flex gap-1" aria-label={`Won ${form.wins} of last ${form.played}`}>
            {form.results.map((r, i) => (
              <span
                key={i}
                className={`flex size-5 items-center justify-center rounded-full text-[10px] font-black ${
                  r.won ? "bg-emerald-500 text-slate-950" : "bg-rose-500/80 text-white"
                }`}
              >
                {r.won ? "W" : "L"}
              </span>
            ))}
          </p>
          <ul className="mt-1.5 space-y-0.5 text-[11px] text-muted-foreground">
            {form.results.map((r, i) => (
              <li key={i} className="truncate tabular-nums">
                {r.label} · {r.when}
              </li>
            ))}
          </ul>
          {form.avgTotal180s != null && (
            <p className="mt-1.5 text-[11px] tabular-nums text-muted-foreground">
              🎯 Matches averaged {form.avgTotal180s.toFixed(1)} total 180s (both players)
            </p>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Collapsible form guide + head-to-head, from results recorded in
 * this app (all tournaments). Scope is labelled honestly — averages
 * aren't stored, so none are shown rather than invented.
 */
export function FormGuide({ match, allMatches }: { match: Match; allMatches: Match[] }) {
  const [open, setOpen] = useState(false);
  const formA = formFor(match.player_a, allMatches, match.id);
  const formB = formFor(match.player_b, allMatches, match.id);
  const meetings = allMatches
    .filter(
      (m) =>
        m.id !== match.id &&
        m.score_a != null &&
        m.score_b != null &&
        ((playersMatch(m.player_a, match.player_a) && playersMatch(m.player_b, match.player_b)) ||
          (playersMatch(m.player_a, match.player_b) && playersMatch(m.player_b, match.player_a))),
    )
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at));
  const aWins = meetings.filter((m) => {
    const aIsA = playersMatch(m.player_a, match.player_a);
    return aIsA ? m.score_a! > m.score_b! : m.score_b! > m.score_a!;
  }).length;
  const bWins = meetings.length - aWins;

  return (
    <div className="mt-3 rounded-xl border border-slate-800 bg-slate-900/40">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
      >
        <span className="flex-1 text-xs font-bold uppercase tracking-widest">
          📈 Form &amp; head-to-head
        </span>
        <span className="text-[10px] tabular-nums text-muted-foreground">
          {surname(match.player_a)} {formA.wins}/{formA.played} · {surname(match.player_b)}{" "}
          {formB.wins}/{formB.played}
        </span>
        <ChevronDown
          className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="border-t border-slate-800 px-3 py-3">
          <div className="grid grid-cols-2 gap-3">
            <FormColumn player={match.player_a} form={formA} />
            <FormColumn player={match.player_b} form={formB} />
          </div>
          <div className="mt-3 border-t border-slate-800 pt-2.5">
            <p className="text-xs font-bold uppercase tracking-widest">Head-to-head</p>
            {meetings.length === 0 ? (
              <p className="mt-1 text-[11px] text-muted-foreground">
                No recent meetings found in the app's records.
              </p>
            ) : (
              <>
                <p className="mt-1 text-sm font-semibold tabular-nums">
                  {surname(match.player_a)} {aWins}–{bWins} {surname(match.player_b)}
                  <span className="text-muted-foreground">
                    {" "}
                    · {meetings.length} meeting{meetings.length === 1 ? "" : "s"} recorded
                  </span>
                </p>
                <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
                  {meetings.slice(0, 3).map((m) => (
                    <li key={m.id} className="tabular-nums">
                      {m.player_a} {m.score_a}–{m.score_b} {m.player_b} ·{" "}
                      {new Date(m.starts_at).toLocaleDateString(undefined, {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                      {m.tournament ? ` · ${m.tournament}` : ""}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="mt-2 text-[10px] text-muted-foreground">
              From results recorded in this app, all tournaments. Player averages aren't stored,
              so none are shown.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
