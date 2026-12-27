import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Trophy } from "lucide-react";
import { playCheer } from "@/lib/sound";
import { provisionalPoints } from "@/lib/live-sync";
import { Switch } from "@/components/ui/switch";
import { AppShell } from "@/components/AppShell";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { EmptyState } from "@/components/EmptyState";
import { RowListSkeleton } from "@/components/Skeletons";
import { LiveSessionScoreboard } from "@/components/LiveSessionScoreboard";
import { FixturePosterButton, ShareTableButton } from "@/components/ShareButtons";
import { PlayerCards } from "@/components/PlayerCards";
import { CountUp, animDelay } from "@/components/Animations";
import {
  useProfiles,
  useSession,
  useTournamentLeaderboard,
  useTournaments,
  useMatches,
  useVisiblePredictions,
  isLive,
  matchTournament,
  type LeaderboardRow,
} from "@/lib/league";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";


export const Route = createFileRoute("/_authenticated/leaderboard")({
  component: LeaderboardPage,
  head: () => ({
    meta: [
      { title: "League Table | Darts Predictor League" },
      {
        name: "description",
        content:
          "Live darts standings that reset for every tournament.",
      },
      { property: "og:title", content: "League Table | Darts Predictor League" },
      {
        property: "og:description",
        content: "Per-tournament darts standings.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

function LeaderboardPage() {
  const [moreOpen, setMoreOpen] = useState(false);
  const { data: user } = useSession();
  const { data: perTournament = [], isLoading } = useTournamentLeaderboard();
  const { data: tournaments = [] } = useTournaments();
  const { data: profiles = [] } = useProfiles();
  const avatarByUser = useMemo(
    () => new Map(profiles.map((p) => [p.id, p.avatar_url])),
    [profiles],
  );

  const active = tournaments.filter((t) => t.is_active);

  const [selected, setSelected] = useState<string | null>(null);
  const current = selected ?? active[0]?.tournament ?? tournaments[0]?.tournament ?? "";

  const baseRows: LeaderboardRow[] = useMemo(
    () =>
      perTournament
        .filter((r) => r.tournament === current)
        .slice()
        .sort((a, b) => (b.points ?? 0) - (a.points ?? 0)),
    [current, perTournament],
  );

  const { data: matches = [] } = useMatches();
  const { data: allPreds = [] } = useVisiblePredictions();
  const liveMatches = matches.filter((m) => isLive(m) && matchTournament(m) === current);
  const anyLive = liveMatches.length > 0;
  const [livePref, setLivePref] = useState<boolean | null>(null);
  const liveOn = anyLive && (livePref ?? true);

  const provisional = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of liveMatches) {
      for (const p of allPreds.filter((x) => x.match_id === m.id)) {
        const pts = provisionalPoints({ a: m.live_a!, b: m.live_b! }, p);
        map.set(p.user_id, (map.get(p.user_id) ?? 0) + pts);
      }
    }
    return map;
  }, [liveMatches, allPreds]);

  const rows: LeaderboardRow[] = useMemo(() => {
    if (!liveOn) return baseRows;
    return baseRows
      .slice()
      .sort(
        (a, b) =>
          (b.points ?? 0) + (provisional.get(b.user_id ?? "") ?? 0) -
          ((a.points ?? 0) + (provisional.get(a.user_id ?? "") ?? 0)),
      );
  }, [baseRows, liveOn, provisional]);
  const baseRank = new Map(baseRows.map((r, i) => [r.user_id, i]));

  // Movement vs the positions this phone last saw (animation pack).
  const [prevPositions, setPrevPositions] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!current) return;
    try {
      const raw = localStorage.getItem(`table-positions:${current}`);
      setPrevPositions(raw ? (JSON.parse(raw) as Record<string, number>) : {});
    } catch {
      setPrevPositions({});
    }
  }, [current]);
  const orderKey = rows.map((r) => r.user_id).join(",");
  useEffect(() => {
    if (!current || rows.length === 0) return;
    const t = setTimeout(() => {
      try {
        localStorage.setItem(
          `table-positions:${current}`,
          JSON.stringify(Object.fromEntries(rows.map((r, i) => [r.user_id, i]))),
        );
      } catch { /* storage unavailable */ }
    }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, orderKey]);

  return (
    <AppShell title="Table" subtitle="Standings reset each tournament">
      {tournaments.length > 0 && (
        <Select value={current} onValueChange={setSelected}>
          <SelectTrigger className="h-11 w-full">
            <SelectValue placeholder="Choose a tournament" />
          </SelectTrigger>
          <SelectContent>
            {tournaments.map((t) => (
              <SelectItem key={t.tournament} value={t.tournament}>
                {t.tournament}
                {t.is_active ? " · live" : " · finished"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {anyLive && (
        <label className="panel mt-4 flex items-center justify-between gap-3 p-3">
          <span>
            <span className="block font-display text-sm font-bold uppercase tracking-wider">Live Preview</span>
            <span className="block text-xs text-muted-foreground">As it stands if live matches ended now · Provisional (Live)</span>
          </span>
          <Switch checked={liveOn} onCheckedChange={setLivePref} aria-label="Live Preview" />
        </label>
      )}

      {rows.length > 0 && (
        <button
          type="button"
          onClick={playCheer}
          className="chalkboard leader-glow mt-4 w-full rounded-xl p-4 text-left"
          aria-label="Play crowd cheer"
        >
          <div className="flex items-center gap-4">
            <PlayerAvatar
              path={avatarByUser.get(rows[0]?.user_id ?? "")}
              name={rows[0]?.display_name}
              className="size-16 shrink-0 ring-2 ring-accent/60"
            />
            <div className="min-w-0">
              <p className="font-display text-xs uppercase tracking-[0.3em] opacity-70">Tonight's leader</p>
              <p className="chalk-text truncate font-display text-3xl font-bold uppercase">
                {rows[0]?.display_name}
              </p>
              <p className="font-display text-lg text-accent"><CountUp value={rows[0]?.points ?? 0} /> pts</p>
            </div>
          </div>
        </button>
      )}

      <div className="mt-4">
        {isLoading ? (
          <RowListSkeleton />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Trophy className="size-6" />}
            title="No points yet"
            description="Points land here as soon as results are entered for this tournament."
          />
        ) : (
          <ol className="space-y-2">
            {rows.map((row, i) => {
              const isMe = row.user_id === user?.id;
              const prevPos = row.user_id ? prevPositions[row.user_id] : undefined;
              const move = prevPos == null ? 0 : prevPos - i;
              return (
                <li
                  key={row.user_id}
                  style={animDelay(i)}
                  className={`panel anim-card grid grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-3 p-3 ${
                    isMe ? "ring-1 ring-primary/60" : ""
                  } ${i === 0 ? "leader-glow" : ""}`}
                >
                  <span
                    className={`grid size-9 shrink-0 place-items-center rounded-full font-display text-lg font-bold ${
                      i === 0
                        ? "bg-gold/20 text-gold"
                        : i < 3
                          ? "bg-primary/15 text-primary"
                          : "bg-secondary text-muted-foreground"
                    }`}
                  >
                    {i + 1}
                  </span>
                  <PlayerAvatar
                    path={avatarByUser.get(row.user_id ?? "")}
                    name={row.display_name}
                    className="size-9"
                  />

                  <div className="min-w-0">
                    <p className="truncate font-semibold">
                      {row.display_name}
                      {move > 0 && <span className="ml-2 text-xs font-bold text-primary" aria-label={`up ${move}`}>▲{move}</span>}
                      {move < 0 && <span className="ml-2 text-xs font-bold text-destructive" aria-label={`down ${-move}`}>▼{-move}</span>}
                      {isMe && <span className="ml-2 text-xs text-primary">you</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {row.predictions_made ?? 0} played · {row.exact_hits ?? 0} exact
                    </p>
                  </div>
                  <span className="shrink-0 text-right">
                    <CountUp
                      value={(row.points ?? 0) + (liveOn ? (provisional.get(row.user_id ?? "") ?? 0) : 0)}
                      className="block font-display text-2xl font-bold tabular-nums"
                    />
                    {liveOn && (() => {
                      const prov = provisional.get(row.user_id ?? "") ?? 0;
                      const move = (baseRank.get(row.user_id) ?? i) - i;
                      return (
                        <span className="block text-[10px] font-semibold uppercase tracking-wide text-destructive">
                          {move > 0 ? <span className="text-primary">▲{move} </span> : move < 0 ? <span>▼{-move} </span> : null}
                          +{prov} Provisional (Live)
                        </span>
                      );
                    })()}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <div className="mt-4">
        <LiveSessionScoreboard />
      </div>

      <button
        type="button"
        aria-expanded={moreOpen}
        onClick={() => setMoreOpen((v) => !v)}
        className="panel mt-4 flex h-11 w-full items-center justify-center gap-2 font-display text-sm font-bold uppercase tracking-wider"
      >
        More — share &amp; player cards
        <ChevronDown className={`size-4 transition-transform ${moreOpen ? "rotate-180" : ""}`} />
      </button>

      {moreOpen && (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <ShareTableButton tournament={current} rows={rows} compact />
            <FixturePosterButton compact />
          </div>
          <PlayerCards />
        </>
      )}
    </AppShell>
  );
}
