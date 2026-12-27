import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PlayerFlag } from "@/components/PlayerFlag";
import { getLiveScores } from "@/lib/live-scores.functions";
import { isPlaceholderMatch, type Match } from "@/lib/league";

/**
 * Live scores trial (27 Dec 2026): shows the in-play sets score from
 * the free feed, refreshed once a minute from one shared server cache.
 * Silent-fail — if the feed has nothing, this renders nothing (or one
 * discreet "unavailable" line on the Dashboard card). No toasts, no
 * pop-ups, picks/results untouched.
 */

export type LiveScoreData = {
  state: "live" | "finished" | "not_started" | "unavailable";
  score_a: number | null;
  score_b: number | null;
  detail: string | null;
  updated_at: string;
};

const WINDOW_MS = 5 * 60 * 60 * 1000;

/** Fixtures that could be in play right now: started, unscored, same session. */
export function liveCandidates(matches: Match[], now = Date.now()): Match[] {
  return matches
    .filter(
      (m) =>
        !m.archived &&
        m.status !== "finished" &&
        m.score_a == null &&
        m.score_b == null &&
        !isPlaceholderMatch(m) &&
        new Date(m.starts_at).getTime() <= now &&
        now - new Date(m.starts_at).getTime() <= WINDOW_MS,
    )
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at))
    .slice(0, 3);
}

export function useLiveScores(matches: Match[]) {
  const fetchScores = useServerFn(getLiveScores);
  const candidates = liveCandidates(matches);
  const key = candidates.map((m) => m.id).join(",");
  return useQuery({
    queryKey: ["live-scores", key],
    enabled: candidates.length > 0,
    refetchInterval: 60_000,
    staleTime: 45_000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<Record<string, LiveScoreData>> => {
      try {
        const r = await fetchScores({
          data: {
            fixtures: candidates.map((m) => ({
              id: m.id,
              player_a: m.player_a,
              player_b: m.player_b,
              starts_at: m.starts_at,
            })),
          },
        });
        return (r.scores ?? {}) as Record<string, LiveScoreData>;
      } catch {
        return {}; // silent — the card simply doesn't show
      }
    },
  });
}

const updatedLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  });

/** Pulsing live dot (animation pack). */
export function LiveDot() {
  return <span className="live-dot" aria-hidden />;
}

/** Sets score that flips when it changes (animation pack). */
export function FlipScore({ a, b, className }: { a: number | null; b: number | null; className?: string }) {
  return (
    <span key={`${a}-${b}`} className={`score-flip tabular-nums ${className ?? ""}`}>
      {a}–{b}
    </span>
  );
}

/** One-line live score for a match, or null when there's nothing to show. */
export function LiveScoreLine({
  match,
  score,
}: {
  match: Match;
  score: LiveScoreData | undefined;
}) {
  if (!score || score.state === "not_started" || score.state === "unavailable") return null;
  if (score.score_a == null || score.score_b == null) return null;
  const live = score.state === "live";
  return (
    <p className="text-sm font-bold tabular-nums" aria-live="polite">
      {live ? <><LiveDot /> LIVE — </> : "Full time on feed — "}
      {match.player_a} <FlipScore a={score.score_a} b={score.score_b} /> {match.player_b}
      {live && score.detail ? (
        <span className="font-semibold text-muted-foreground"> · {score.detail}</span>
      ) : null}
      <span className="ml-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        updated {updatedLabel(score.updated_at)}
      </span>
    </p>
  );
}

/**
 * Dashboard live card: appears only while a match is in its playing
 * window. Before throw-off (and on non-match days) it renders nothing,
 * so the decluttered Dashboard is unchanged.
 */
export function LiveScoresCard({ matches }: { matches: Match[] }) {
  const candidates = liveCandidates(matches);
  const { data: scores = {} } = useLiveScores(matches);
  if (candidates.length === 0) return null;

  const shown = candidates.filter((m) => {
    const s = scores[m.id];
    return s && (s.state === "live" || s.state === "finished");
  });
  const anyUnavailable = candidates.some((m) => scores[m.id]?.state === "unavailable");

  return (
    <section className="panel anim-card mt-4 border-destructive/50 p-4" aria-label="Live scores">
      <div className="flex items-center gap-2">
        <h2 className="font-display text-xl font-bold uppercase"><LiveDot /> Live now</h2>
        <span className="ml-auto text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          Trial · updates every minute
        </span>
      </div>
      {shown.length > 0 ? (
        <ul className="mt-2 space-y-2">
          {shown.map((m) => (
            <li key={m.id}>
              <p className="font-display text-lg font-bold uppercase">
                <PlayerFlag name={m.player_a} /> {m.player_a}{" "}
                <FlipScore a={scores[m.id].score_a} b={scores[m.id].score_b} className="text-accent" />{" "}
                <PlayerFlag name={m.player_b} /> {m.player_b}
              </p>
              <LiveScoreLine match={m} score={scores[m.id]} />
              {scores[m.id].state === "finished" && (
                <p className="text-xs text-muted-foreground">
                  Result still needs entering in Admin — nothing is saved automatically.
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">
          {anyUnavailable
            ? "Live score unavailable right now — picks and results carry on as normal."
            : "Waiting for the first score from the feed…"}
        </p>
      )}
    </section>
  );
}
