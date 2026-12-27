import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronDown, PartyPopper, Target, Trophy } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { runTimeAutoCorrectCheck } from "@/lib/time-autocorrect.functions";
import {
  formatDate,
  isPlaceholderMatch,
  predictionPoints,
  useMatches,
  useMyPredictions,
  useSession,
  useTournamentLeaderboard,
  useTournaments,
} from "@/lib/league";
import { Button } from "@/components/ui/button";
import { NextFixtureCountdown } from "@/components/NextFixtureCountdown";
import { LiveMatchPredictions } from "@/components/LiveMatchPredictions";
import { TodaySummary } from "@/components/TodaySummary";
import { LiveSessionScoreboard } from "@/components/LiveSessionScoreboard";
import { LiveScoresCard } from "@/components/LiveScore";
import { FixturePosterButton, ShareTableButton } from "@/components/ShareButtons";
import { CountUp, MaxEightConfetti, animDelay } from "@/components/Animations";

export const Route = createFileRoute("/_authenticated/dashboard")({
  component: Dashboard,
  head: () => ({
    meta: [
      { title: "Your Dashboard | Darts Predictor League" },
      {
        name: "description",
        content:
          "See your points, league rank, open predictions and a live countdown to the next darts fixture.",
      },
      { property: "og:title", content: "Your Dashboard | Darts Predictor League" },
      {
        property: "og:description",
        content: "Points, rank and a countdown to the next darts fixture.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

function Dashboard() {
  const [moreOpen, setMoreOpen] = useState(false);
  const queryClient = useQueryClient();
  const autoCorrectCheck = useServerFn(runTimeAutoCorrectCheck);
  // Start-time auto-correct (Marc, 27 Dec 2026): a throttled server
  // check on Dashboard load so lock times track the feed's listed
  // starts. Silent; refreshes fixtures only if a time moved.
  useEffect(() => {
    autoCorrectCheck()
      .then((r) => {
        if (r.changed > 0) queryClient.invalidateQueries({ queryKey: ["matches"] });
      })
      .catch(() => null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { data: user } = useSession();
  const { data: matches = [] } = useMatches();
  const { data: predictions = [] } = useMyPredictions(user?.id);
  const { data: standings = [] } = useTournamentLeaderboard();
  const { data: tournaments = [] } = useTournaments();

  void tournaments;
  // Current = latest competition with fixtures not yet archived by an admin reset.
  // A finished competition stays on show (for the champion banner) until it's reset.
  const latestLive = matches
    .filter((m) => !m.archived)
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0];
  const currentTournament = latestLive ? latestLive.tournament || "Other" : null;
  const hasActive = !!latestLive;

  const board = useMemo(
    () =>
      standings
        .filter((r) => hasActive && r.tournament === currentTournament)
        .slice()
        .sort((a, b) => (b.points ?? 0) - (a.points ?? 0)),
    [standings, currentTournament],
  );

  // Only the current (still running) competition — after an admin reset there is none until new fixtures arrive.
  const curMatches = matches.filter(
    (m) => !m.archived && (m.tournament || "Other") === currentTournament && hasActive,
  );
  const lastPlayed = curMatches
    .filter((m) => m.score_a !== null && m.score_b !== null)
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at))
    .slice(0, 1);
  const finished = lastPlayed;
  const allDone =
    curMatches.length > 0 && curMatches.every((m) => m.score_a !== null && m.score_b !== null);
  const champion = allDone ? board[0] : undefined;

  return (
    <AppShell
      title="Dashboard"
      subtitle={hasActive && currentTournament ? currentTournament : "Waiting for the next competition"}
    >
      {/* Declutter (26 Dec): three headline cards, everything else folded under More. */}
      <MaxEightConfetti matches={matches} predictions={predictions} userId={user?.id} />
      <div className="anim-card" style={animDelay(0)}>
        <TodaySummary matches={matches} predictions={predictions} />
      </div>

      <div className="anim-card mt-4" style={animDelay(1)}>
        <LiveSessionScoreboard />
      </div>

      {champion && (
        <section className="panel anim-card mt-4 border-gold/60 p-4 text-center" style={animDelay(2)}>
          <PartyPopper className="mx-auto size-8 text-gold" />
          <h2 className="mt-1 font-display text-2xl font-bold uppercase text-gradient-gold">
            Congratulations {champion.display_name}!
          </h2>
          <p className="text-sm text-muted-foreground">
            {currentTournament} champion with {champion.points ?? 0} pts
          </p>
        </section>
      )}

      <LiveScoresCard matches={matches} />

      <div className="anim-card mt-4" style={animDelay(2)}>
        <NextFixtureCountdown
          matches={matches}
          myWinner={
            predictions.find(
              (p) =>
                p.match_id ===
                matches
                  .filter((m) => m.status === "upcoming" && !isPlaceholderMatch(m) && new Date(m.starts_at).getTime() > Date.now())
                  .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0]?.id,
            )?.predicted_winner ?? null
          }
        />
      </div>

      <div className="anim-card mt-3 grid grid-cols-3 gap-2" style={animDelay(3)}>
        <ShareTableButton tournament={currentTournament ?? ""} rows={board} compact />
        <FixturePosterButton compact />
        <Button
          type="button"
          variant="secondary"
          className="h-10 gap-1.5 px-2 text-xs"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((v) => !v)}
        >
          More
          <ChevronDown className={`size-4 transition-transform ${moreOpen ? "rotate-180" : ""}`} />
        </Button>
      </div>

      {moreOpen && (
        <>
          <div className="anim-card mt-4" style={animDelay(0)}>
            <LiveMatchPredictions />
          </div>

          <section className="panel anim-card mt-4 p-4" style={animDelay(1)}>
            <div className="flex items-center gap-2">
              <Target className="size-4 text-accent" />
              <h2 className="font-display text-xl font-bold uppercase">Last match played</h2>
            </div>
            {finished.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">No results in yet.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {finished.map((m) => {
                  const pts = predictionPoints(m, predictions.find((p) => p.match_id === m.id));
                  return (
                    <li key={m.id} className="rounded-lg bg-secondary/50 p-3">
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                        <p className="truncate text-sm font-semibold">
                          {m.player_a} <span className="text-muted-foreground">vs</span> {m.player_b}
                        </p>
                        <span className="shrink-0 font-display text-lg font-bold">
                          {m.score_a}–{m.score_b}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {formatDate(m.starts_at)} ·{" "}
                        {pts === null ? (
                          "No prediction"
                        ) : (
                          <span className={pts > 0 ? "text-primary" : "text-accent"}>
                            You scored {pts} pt{pts === 1 ? "" : "s"}
                          </span>
                        )}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="panel anim-card mt-4 p-4" style={animDelay(2)}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Trophy className="size-4 text-gold" />
                <h2 className="font-display text-xl font-bold uppercase">League table</h2>
              </div>
              <Link to="/leaderboard" className="text-xs font-bold uppercase tracking-wide text-primary">
                Full table →
              </Link>
            </div>
            <ul className="mt-3 space-y-2">
              {board.slice(0, 5).map((row, i) => (
                <li key={row.user_id} className="flex items-center justify-between text-sm">
                  <span className="truncate">
                    <span className="mr-2 font-display text-lg text-gold">{i + 1}</span>
                    {row.display_name}
                  </span>
                  <CountUp value={row.points ?? 0} className="font-bold tabular-nums" />
                </li>
              ))}
              {board.length === 0 && (
                <li className="text-sm text-muted-foreground">Nobody on the board yet.</li>
              )}
            </ul>
          </section>
        </>
      )}
    </AppShell>
  );
}

function Stat({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string | number;
  highlight?: boolean;
}) {
  return (
    <div className="panel p-3 text-center">
      <p
        className={`font-display text-3xl font-bold ${highlight ? "text-gradient-gold" : "text-foreground"}`}
      >
        {value}
      </p>
      <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
        {label}
      </p>
    </div>
  );
}
