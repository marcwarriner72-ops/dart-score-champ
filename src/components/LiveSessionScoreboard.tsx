import { useEffect, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock, Crown } from "lucide-react";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { PlayerFlag } from "@/components/PlayerFlag";
import { FlipScore, LiveDot, useLiveScores } from "@/components/LiveScore";
import { CountUp } from "@/components/Animations";
import {
  isPlaceholderMatch,
  matchTournament,
  predictionPoints,
  useMatches,
  useProfiles,
  useSession,
  useTournaments,
  useVisiblePredictions,
  type Match,
} from "@/lib/league";

/**
 * Live session scoreboard (suggestion 9): points banked today per player,
 * today's leader, finished scores ticked off and what's still to play.
 * Everything is computed live from the database — on non-match days it
 * shows the next session instead of going blank. Only finished matches
 * contribute points, so rivals' unstarted picks are never revealed.
 */

const dayKey = (iso: string) =>
  new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const dayLabel = (key: string) =>
  new Date(`${key}T12:00:00`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  });
const shortName = (n: string) =>
  n.replace(" Allah Warriner", "").replace("Board Bomber ", "").replace("JOSH", "Josh");

export function LiveSessionScoreboard() {
  const { data: user } = useSession();
  const { data: matches = [] } = useMatches();
  const { data: predictions = [] } = useVisiblePredictions();
  const { data: profiles = [] } = useProfiles();
  const { data: tournaments = [] } = useTournaments();
  const qc = useQueryClient();
  const { data: liveScores = {} } = useLiveScores(matches);

  // Keep banked points fresh as results are entered (matches already poll).
  useEffect(() => {
    const id = setInterval(() => {
      qc.invalidateQueries({ queryKey: ["all-predictions"] });
    }, 30000);
    return () => clearInterval(id);
  }, [qc]);

  const board = useMemo(() => {
    const activeTournament =
      tournaments.find((t) => t.is_active)?.tournament ??
      matches
        .filter((m) => !m.archived)
        .sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0]
        ?.tournament ??
      null;
    if (!activeTournament) return null;

    // Real fixtures only — locked placeholders never count as a match day.
    const fixtures = matches
      .filter(
        (m) =>
          !m.archived &&
          matchTournament(m) === activeTournament &&
          !isPlaceholderMatch(m),
      )
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    if (fixtures.length === 0) return null;

    const days = [...new Set(fixtures.map((m) => dayKey(m.starts_at)))].sort();
    const today = dayKey(new Date().toISOString());
    const sessionKey =
      days.find((d) => d === today) ??
      days.find((d) => d > today) ??
      days[days.length - 1];
    const dayNumber = days.indexOf(sessionKey) + 1;
    const isToday = sessionKey === today;
    const isNext = sessionKey > today;

    const session: Match[] = fixtures.filter((m) => dayKey(m.starts_at) === sessionKey);
    const finished = session.filter(
      (m) => m.status === "finished" && m.score_a != null && m.score_b != null,
    );
    const remaining = session.filter((m) => !finished.includes(m));
    const finishedIds = new Set(finished.map((m) => m.id));

    // Points banked this session, finished matches only.
    const banked = new Map<string, number>();
    for (const p of predictions) {
      if (!finishedIds.has(p.match_id)) continue;
      const m = finished.find((x) => x.id === p.match_id)!;
      banked.set(p.user_id, (banked.get(p.user_id) ?? 0) + (predictionPoints(m, p) ?? 0));
    }

    const players = (profiles as { id: string; display_name: string | null; avatar_url?: string | null }[])
      .filter((p) => p.display_name)
      .map((p) => ({
        id: p.id,
        name: p.display_name!,
        avatar: p.avatar_url ?? null,
        pts: banked.get(p.id) ?? 0,
      }))
      .sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name));
    const topPts = players[0]?.pts ?? 0;

    return {
      tournament: activeTournament,
      sessionKey,
      dayNumber,
      isToday,
      isNext,
      session,
      finished,
      remaining,
      players,
      topPts,
    };
  }, [matches, predictions, profiles, tournaments]);

  if (!board) return null;

  const heading = board.isToday
    ? `Today so far — Day ${board.dayNumber}`
    : board.isNext
      ? `Next session — Day ${board.dayNumber}`
      : `Last session — Day ${board.dayNumber}`;
  const done = board.finished.length;
  const total = board.session.length;

  return (
    <section
      aria-label="Live session scoreboard"
      className="overflow-hidden rounded-xl border-2 border-primary/40 bg-card shadow-[var(--shadow-panel)]"
    >
      <div className="bg-[image:var(--gradient-felt)] px-4 pb-3 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h2 className="font-display text-3xl font-bold uppercase leading-none">
            {heading}
          </h2>
          <p className="text-xs font-bold uppercase tracking-widest text-primary">
            {dayLabel(board.sessionKey)}
          </p>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {board.tournament}
          {board.isNext
            ? " · points start banking as results go in"
            : board.isToday
              ? " · points banked as results go in"
              : " · final points for the day"}
        </p>

        <ol className="mt-3 space-y-1.5">
          {board.players.map((p) => {
            const leading = board.topPts > 0 && p.pts === board.topPts;
            return (
              <li
                key={p.id}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 ${
                  leading
                    ? "leader-glow bg-primary/20 ring-1 ring-primary/70"
                    : "bg-secondary/50"
                }`}
              >
                <PlayerAvatar path={p.avatar} name={p.name} className="size-8 shrink-0" />
                <span className="min-w-0 flex-1 truncate font-semibold">
                  {shortName(p.name)}
                  {p.id === user?.id && (
                    <span className="ml-2 text-xs text-primary">you</span>
                  )}
                </span>
                {leading && <Crown className="size-5 shrink-0 text-gold" aria-label="Today's leader" />}
                <span
                  className={`shrink-0 font-display text-2xl font-bold tabular-nums ${
                    leading ? "text-primary" : ""
                  }`}
                >
                  <CountUp value={p.pts} />
                </span>
              </li>
            );
          })}
        </ol>

        <div className="mt-3">
          <div
            className="h-2 overflow-hidden rounded-full bg-secondary"
            role="progressbar"
            aria-valuenow={done}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-label={`${done} of ${total} matches done`}
          >
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: total ? `${(done / total) * 100}%` : "0%" }}
            />
          </div>
          <p className="mt-1 text-right text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
            {done} of {total} matches done
          </p>
        </div>
      </div>

      <ul className="divide-y divide-border/60 px-4">
        {board.session.map((m) => {
          const isDone = board.finished.includes(m);
          return (
            <li key={m.id} className="flex items-center gap-3 py-2.5 text-sm">
              {isDone ? (
                <CheckCircle2 className="size-5 shrink-0 text-primary" aria-label="Finished" />
              ) : (
                <Clock className="size-5 shrink-0 text-muted-foreground" aria-label="Still to play" />
              )}
              <span className={`min-w-0 flex-1 truncate ${isDone ? "font-semibold" : ""}`}>
                <PlayerFlag name={m.player_a} /> {m.player_a}{" "}
                <span className="text-muted-foreground">v</span> <PlayerFlag name={m.player_b} />{" "}
                {m.player_b}
              </span>
              {isDone ? (
                <span className="shrink-0 font-display text-lg font-bold tabular-nums">
                  {m.score_a}–{m.score_b}
                </span>
              ) : liveScores[m.id]?.state === "live" || liveScores[m.id]?.state === "finished" ? (
                <span className="shrink-0 font-display text-lg font-bold tabular-nums text-destructive">
                  <LiveDot /> <FlipScore a={liveScores[m.id].score_a} b={liveScores[m.id].score_b} />
                </span>
              ) : (
                <span className="shrink-0 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                  {timeLabel(m.starts_at)}
                  {board.isNext ? "" : " · still to play"}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
