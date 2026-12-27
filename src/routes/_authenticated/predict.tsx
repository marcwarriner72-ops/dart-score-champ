import { LiveBadge } from "@/components/LiveBadge";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/AppShell";
import { MatchListSkeleton } from "@/components/Skeletons";
import { EmptyState } from "@/components/EmptyState";
import { throwDart } from "@/components/DartThrow";
import { CalendarCheck, ChevronDown, Lock } from "lucide-react";
import { CountryFlag } from "@/components/CountryFlag";
import { PlayerFlag } from "@/components/PlayerFlag";
import { PushOptIn } from "@/components/Push";
import { PickDistribution } from "@/components/PickDistribution";
import { FormGuide, OddsStrip, OddsVsLads, useMatchOdds, type MatchOddsData } from "@/components/OddsForm";
import { LiveScoreLine, useLiveScores, type LiveScoreData } from "@/components/LiveScore";
import {
  formatDate,
  guessCountry,
  hasStarted,
  isLive,
  isPlaceholderMatch,
  matchFormatLabel,
  matchTournament,
  useMatches,
  useMyPredictions,
  useProfiles,
  useSession,
  useVisiblePredictions,
  type Match,
} from "@/lib/league";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const ALL_TOURNAMENTS = "__all__";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/_authenticated/predict")({
  component: PredictPage,
  head: () => ({
    meta: [
      { title: "Make Predictions | Darts Predictor League" },
      {
        name: "description",
        content:
          "Pick winners and exact leg scores for upcoming darts fixtures. Predictions can be edited right up until throw-off.",
      },
      { property: "og:title", content: "Make Predictions | Darts Predictor League" },
      {
        property: "og:description",
        content: "Pick winners and exact leg scores before each darts match starts.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

function PredictPage() {
  const { data: user } = useSession();
  const { data: matches = [], isLoading } = useMatches();
  const { data: predictions = [] } = useMyPredictions(user?.id);
  const { data: visiblePredictions = [] } = useVisiblePredictions();
  const { data: profiles = [] } = useProfiles();
  // Tick so the reveal flips the moment a match locks, without a reload.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(t);
  }, []);
  const [tournament, setTournament] = useState<string>(ALL_TOURNAMENTS);
  const [onlyUnpredicted, setOnlyUnpredicted] = useState(false);
  const [expanded, setExpanded] = useState<Set<string> | null>(null);

  const liveNow = matches.filter(isLive);
  // Pick reveal: matches that have locked (throw-off passed) but not
  // finished. RLS only lets us see rivals' predictions once a match has
  // started, and we double-check starts_at here, so nothing can show
  // before lock. Keep to the last 36 hours so the list stays short.
  const revealed = matches.filter(
    (m) =>
      m.status !== "finished" &&
      !isPlaceholderMatch(m) &&
      new Date(m.starts_at).getTime() <= now &&
      new Date(m.starts_at).getTime() > now - 36 * 60 * 60 * 1000,
  );
  const { data: liveScores = {} } = useLiveScores(matches);
  const { data: oddsMap = {} } = useMatchOdds(matches);
  const open = matches.filter((m) => m.status === "upcoming" && !hasStarted(m));
  const tournaments = Array.from(new Set(open.map(matchTournament)));
  const inTournament =
    tournament === ALL_TOURNAMENTS ? open : open.filter((m) => matchTournament(m) === tournament);
  // Placeholder fixtures (next round, players/times unconfirmed) show in
  // the list but cannot be predicted on yet, so they stay out of the
  // counts and the "to predict" filter.
  const predictable = inTournament.filter((m) => !isPlaceholderMatch(m));
  const visible = onlyUnpredicted
    ? predictable.filter((m) => !predictions.some((p) => p.match_id === m.id))
    : inTournament;

  const remaining = predictable.filter((m) => !predictions.some((p) => p.match_id === m.id)).length;
  const done = predictable.length - remaining;
  const next = open.find((m) => !isPlaceholderMatch(m));

  const groups = tournaments
    .map((t) => ({ name: t, fixtures: visible.filter((m) => matchTournament(m) === t) }))
    .filter((g) => g.fixtures.length > 0);
  const openGroups = expanded ?? new Set(next ? [matchTournament(next)] : []);

  function toggleGroup(name: string) {
    setExpanded(
      new Set(
        openGroups.has(name)
          ? [...openGroups].filter((t) => t !== name)
          : [...openGroups, name],
      ),
    );
  }

  return (
    <AppShell title="Predict" subtitle="Editable until throw-off · 3 pts exact · 1 pt winner · +5 exact 180s">
      {liveNow.length > 0 && (
        <section className="panel mb-4 space-y-2 p-3" aria-label="Matches in play">
          <p className="font-display text-xs uppercase tracking-[0.25em] text-muted-foreground">In play now · picks locked</p>
          {liveNow.map((m) => {
            const mine = predictions.find((p) => p.match_id === m.id);
            return (
              <div key={m.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold"><PlayerFlag name={m.player_a} /> {m.player_a} <span className="text-accent">vs</span> <PlayerFlag name={m.player_b} /> {m.player_b}</p>
                  <p className="text-xs text-muted-foreground">
                    {mine ? `Your pick: ${mine.score_a}–${mine.score_b}` : "No pick"}
                  </p>
                </div>
                <LiveBadge match={m} />
              </div>
            );
          })}
        </section>
      )}
      {revealed.length > 0 && (
        <section className="mb-4 space-y-3" aria-label="Picks revealed">
          <p className="font-display text-sm font-bold uppercase tracking-[0.2em] text-primary">
            🔓 Picks revealed — locked at throw-off
          </p>
          {revealed.map((m) => (
            <PickRevealCard
              key={m.id}
              match={m}
              liveScore={liveScores[m.id]}
              odds={oddsMap[m.id]}
              picks={visiblePredictions.filter((p) => p.match_id === m.id)}
              profiles={profiles}
              myId={user?.id}
            />
          ))}
        </section>
      )}
      <div className="mb-4"><PushOptIn /></div>
      {isLoading ? (
        <MatchListSkeleton />
      ) : open.length === 0 ? (
        <EmptyState
          icon={<CalendarCheck className="size-6" />}
          title="No open fixtures"
          description="Everything has started or finished — see how everyone called it."
          action={
            <Link
              to="/results"
              className="inline-flex h-11 items-center rounded-lg bg-primary px-4 text-sm font-bold uppercase text-primary-foreground transition-transform active:scale-95"
            >
              View results
            </Link>
          }
        />
      ) : (
        <>
          <section className="panel p-4">
            <p className="font-display text-xl font-bold uppercase">
              {remaining === 0 ? "You're all set" : `${remaining} to call`}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {remaining === 0
                ? "Every open fixture is predicted. You can still tweak them until throw-off."
                : `${done} of ${predictable.length} predicted so far.`}
            </p>
            {next && (
              <p className="mt-2 text-xs text-muted-foreground">
                Next up: {next.player_a} vs {next.player_b} · {formatDate(next.starts_at)}
              </p>
            )}
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
              <FilterChip
                active={tournament === ALL_TOURNAMENTS}
                label="All"
                onClick={() => setTournament(ALL_TOURNAMENTS)}
              />
              {tournaments.map((t) => (
                <FilterChip
                  key={t}
                  active={tournament === t}
                  label={t}
                  onClick={() => setTournament(t)}
                />
              ))}
              <FilterChip
                active={onlyUnpredicted}
                label={`To predict (${remaining})`}
                onClick={() => setOnlyUnpredicted((v) => !v)}
              />
            </div>
          </section>

          <div className="mt-4 space-y-4">
            {visible.length === 0 ? (
              <EmptyState
                title="Nothing here"
                description={
                  onlyUnpredicted
                    ? "You've predicted everything in this view."
                    : "No open fixtures in this tournament yet."
                }
              />
            ) : tournament === ALL_TOURNAMENTS ? (
              groups.map((g) => (
                <TournamentSection
                  key={g.name}
                  name={g.name}
                  matches={g.fixtures}
                  expanded={openGroups.has(g.name)}
                  onToggle={() => toggleGroup(g.name)}
                  userId={user?.id}
                  predictions={predictions}
                  allMatches={matches}
                  oddsMap={oddsMap}
                />
              ))
            ) : (
              visible.map((m) => (
                <PredictionCard
                  key={m.id}
                  match={m}
                  userId={user?.id}
                  existing={predictions.find((p) => p.match_id === m.id)}
                  allMatches={matches}
                  odds={oddsMap[m.id]}
                />
              ))
            )}
          </div>
        </>
      )}
    </AppShell>
  );
}

/**
 * Pick reveal moment: once a match locks at throw-off, everyone's picks
 * flip over like cards. Only ever rendered for matches whose starts_at
 * has passed (and RLS hides rivals' picks until then anyway).
 */
function PickRevealCard({
  match,
  picks,
  profiles,
  myId,
  liveScore,
  odds,
}: {
  match: Match;
  odds?: MatchOddsData;
  picks: { user_id: string; predicted_winner: string; score_a: number; score_b: number; guess_180s?: number | null }[];
  profiles: { id: string; display_name: string | null }[];
  myId: string | undefined;
  liveScore?: LiveScoreData;
}) {
  const [flipped, setFlipped] = useState(false);
  useEffect(() => {
    // Animate only the first time this phone sees the reveal.
    const key = `pick-reveal-seen:${match.id}`;
    let seen = false;
    try {
      seen = localStorage.getItem(key) === "1";
      localStorage.setItem(key, "1");
    } catch {
      seen = false;
    }
    if (seen) {
      setFlipped(true);
      return;
    }
    const t = setTimeout(() => setFlipped(true), 60);
    return () => clearTimeout(t);
  }, [match.id]);

  const nameOf = (id: string) =>
    profiles.find((p) => p.id === id)?.display_name ?? "Player";
  const forA = picks.filter((p) => p.predicted_winner === "a").length;
  const forB = picks.length - forA;
  const loneWolf =
    picks.length >= 3 && (forA === 1 || forB === 1)
      ? picks.find((p) => p.predicted_winner === (forA === 1 ? "a" : "b"))
      : undefined;
  const sorted = [...picks].sort((x, y) =>
    x.user_id === myId ? -1 : y.user_id === myId ? 1 : nameOf(x.user_id).localeCompare(nameOf(y.user_id)),
  );

  return (
    <div className="relative overflow-hidden rounded-2xl border-2 border-primary/50 bg-slate-950/90 shadow-2xl">
      <div className="border-b border-slate-800 bg-slate-900/50 px-4 py-3">
        <p className="text-[10px] font-black uppercase tracking-widest text-primary">
          {match.round ?? match.tournament} · {formatDate(match.starts_at)}
        </p>
        <p className="mt-0.5 font-display text-lg uppercase leading-tight">
          <PlayerFlag name={match.player_a} /> {match.player_a} <span className="text-accent">vs</span> <PlayerFlag name={match.player_b} /> {match.player_b}
        </p>
        <LiveScoreLine match={match} score={liveScore} />
        <PickDistribution match={match} picks={picks as never} profiles={profiles} />
        <OddsVsLads match={match} odds={odds} picks={picks} profiles={profiles} />
      </div>
      <ul className="space-y-2 p-3" style={{ perspective: "600px" }}>
        {sorted.map((p, i) => {
          const isLone = loneWolf?.user_id === p.user_id;
          return (
            <li
              key={p.user_id}
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 motion-safe:transition-all motion-safe:duration-500 ${
                isLone
                  ? "border-amber-400/50 bg-amber-400/10"
                  : p.user_id === myId
                    ? "border-emerald-500/50 bg-emerald-500/10"
                    : "border-slate-800 bg-slate-900/60"
              }`}
              style={{
                transform: flipped ? "rotateX(0deg)" : "rotateX(90deg)",
                opacity: flipped ? 1 : 0,
                transitionDelay: `${i * 120}ms`,
                transformOrigin: "top",
              }}
            >
              <span className="min-w-0 truncate text-sm font-bold">
                {nameOf(p.user_id)}
                {p.user_id === myId && <span className="text-emerald-400"> (you)</span>}
                {isLone && " 🐺"}
              </span>
              <span className="shrink-0 text-sm font-semibold tabular-nums">
                {p.predicted_winner === "a" ? match.player_a : match.player_b}{" "}
                {p.score_a}–{p.score_b}
                {p.guess_180s != null && (
                  <span className="text-muted-foreground"> · {p.guess_180s}×180s</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PredictionCard({
  match,
  userId,
  existing,
  allMatches,
  odds,
}: {
  match: Match;
  userId: string | undefined;
  allMatches: Match[];
  odds?: MatchOddsData;
  existing?: { predicted_winner: string; score_a: number; score_b: number; guess_180s?: number | null } | undefined;
}) {
  const queryClient = useQueryClient();
  const [winner, setWinner] = useState<string>(existing?.predicted_winner ?? "");
  const [scoreA, setScoreA] = useState<string>(existing ? String(existing.score_a) : "");
  const [scoreB, setScoreB] = useState<string>(existing ? String(existing.score_b) : "");
  const [guess180s, setGuess180s] = useState<string>(
    existing?.guess_180s == null ? "" : String(existing.guess_180s),
  );
  const [confirming, setConfirming] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const a = Number(scoreA);
      const b = Number(scoreB);
      const { error } = await supabase.from("predictions").upsert(
        {
          match_id: match.id,
          user_id: userId!,
          predicted_winner: winner,
          score_a: a,
          score_b: b,
          guess_180s: guess180s === "" ? null : Number(guess180s),
        },
        { onConflict: "match_id,user_id" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      throwDart("Prediction saved");
      toast.success("Prediction confirmed");
      queryClient.invalidateQueries({ queryKey: ["my-predictions"] });
      queryClient.invalidateQueries({ queryKey: ["all-predictions"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save"),
  });

  function validate() {
    const a = Number(scoreA);
    const b = Number(scoreB);
    if (!winner) return "Pick a winner";
    if (scoreA === "" || scoreB === "" || !Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0)
      return `Enter a valid ${matchFormatLabel(match).toLowerCase()} score`;
    if (a === b) return "A darts match can't end level";
    if ((a > b ? "a" : "b") !== winner) return "Your leg score doesn't match your chosen winner";
    return null;
  }

  function openConfirm() {
    const err = validate();
    if (err) {
      toast.error(err);
      return;
    }
    setConfirming(true);
  }

  const winnerName = winner === "a" ? match.player_a : match.player_b;
  const isLive = new Date(match.starts_at).getTime() <= Date.now();

  const unit = matchFormatLabel(match).toUpperCase();
  const when = new Date(match.starts_at);
  const meta = [match.round, match.match_label].filter(Boolean).join(" · ");
  const n180 = guess180s === "" ? null : Number(guess180s);

  // Placeholder fixture: players and times not officially confirmed yet.
  // Shown so everyone can see the potential pairings, but predicting is
  // blanked out until the real fixture replaces it.
  if (isPlaceholderMatch(match)) {
    return (
      <div className="anim-card relative overflow-hidden rounded-2xl border-2 border-dashed border-slate-700 bg-slate-950/90 shadow-2xl backdrop-blur-md">
        <div className="border-b border-slate-800 bg-slate-900/50 px-4 pb-3 pt-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-primary">
                <CountryFlag code={match.country ?? guessCountry(match.tournament)} />
                <span className="truncate">{match.tournament || "Match"}</span>
              </p>
              {meta && <p className="mt-0.5 truncate font-display text-lg uppercase leading-tight">{meta}</p>}
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[10px] font-black uppercase tracking-widest text-amber-300">
              <Lock className="size-3" /> Locked
            </span>
          </div>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
            {[
              ["Date", "TBC"],
              ["Session", "TBC"],
              ["Start", "TBC"],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-slate-950/70 px-2 py-1.5">
                <dt className="text-[9px] font-semibold uppercase tracking-widest text-muted-foreground">{k}</dt>
                <dd className="truncate text-xs font-bold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="p-4">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-center">
            <p className="text-sm font-bold leading-tight text-slate-300">{match.player_a}</p>
            <span className="text-[10px] font-black text-muted-foreground">VS</span>
            <p className="text-sm font-bold leading-tight text-slate-300">{match.player_b}</p>
          </div>
          <p className="mt-4 flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-xs font-semibold text-amber-200">
            <Lock className="mt-0.5 size-3.5 shrink-0" />
            Predictions unlock once all players and times are officially declared and confirmed.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`anim-card relative overflow-hidden rounded-2xl border-2 bg-slate-950/90 shadow-2xl backdrop-blur-md ${existing ? "border-emerald-500/70 shadow-[0_0_24px_-6px_rgba(16,185,129,0.55)]" : "border-slate-800"}`}>
      <div aria-hidden className={`absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-transparent ${existing ? "via-emerald-400" : "via-primary"} to-transparent`} />

      {/* Header */}
      <div className="border-b border-slate-800 bg-slate-900/50 px-4 pb-3 pt-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-primary">
              <CountryFlag code={match.country ?? guessCountry(match.tournament)} />
              <span className="truncate">{match.tournament || "Match"}</span>
            </p>
            {meta && <p className="mt-0.5 truncate font-display text-lg uppercase leading-tight">{meta}</p>}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className="rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] font-black uppercase tracking-widest text-primary">
              {unit}
            </span>
            {isLive && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-destructive">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-destructive opacity-75" />
                  <span className="relative inline-flex size-2 rounded-full bg-destructive" />
                </span>
                Live
              </span>
            )}
            {existing && !isLive && (
              <span className="rounded-full bg-emerald-500 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest text-slate-950">✓ Locked in</span>
            )}
          </div>
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
          {[
            ["Date", when.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })],
            ["Session", match.session || "—"],
            ["Start", when.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg bg-slate-950/70 px-2 py-1.5">
              <dt className="text-[9px] font-semibold uppercase tracking-widest text-muted-foreground">{k}</dt>
              <dd className="truncate text-xs font-bold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      {existing && (
        <div className="flex items-center gap-2 border-b border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs">
          <span className="font-black uppercase tracking-widest text-emerald-400">Your call</span>
          <span className="truncate font-semibold tabular-nums">
            {existing.predicted_winner === "a" ? match.player_a : match.player_b} {existing.score_a}–{existing.score_b}
            {existing.guess_180s != null ? ` · ${existing.guess_180s} × 180s` : ""}
          </span>
        </div>
      )}

      {/* Scoreboard */}
      <div className="p-4">
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Tap your winner, then enter the score</p>
        <div className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-2">
          {(["a", "b"] as const).map((side, i) => {
            const name = side === "a" ? match.player_a : match.player_b;
            const val = side === "a" ? scoreA : scoreB;
            const set = side === "a" ? setScoreA : setScoreB;
            const active = winner === side;
            const card = (
              <div
                key={side}
                className={`flex flex-col rounded-xl border p-2 transition-all ${active ? "border-primary bg-primary/10 shadow-[0_0_18px_-6px_var(--primary)]" : "border-slate-800 bg-slate-900/60"}`}
              >
                <button
                  type="button"
                  onClick={() => setWinner(side)}
                  className="min-h-10 text-center text-sm font-bold leading-tight active:scale-95"
                >
                  <span className="block text-[9px] font-semibold uppercase tracking-widest text-muted-foreground">
                    Player {i + 1} {active && "· Winner"}
                  </span>
                  {name}
                </button>
                <Input
                  inputMode="numeric"
                  className="mt-2 h-14 border-slate-800 bg-slate-950 text-center font-display text-3xl tabular-nums"
                  value={val}
                  onChange={(e) => set(e.target.value.replace(/\D/g, "").slice(0, 2))}
                  aria-label={`${unit} for ${name}`}
                  placeholder="0"
                />
              </div>
            );
            return i === 0 ? (
              [card, (
                <div key="vs" className="flex flex-col items-center justify-end pb-4">
                  <span className="text-[10px] font-black text-muted-foreground">VS</span>
                  <span className="mt-1 text-[9px] font-bold uppercase tracking-widest text-primary">{unit}</span>
                </div>
              )]
            ) : card;
          })}
        </div>

        <OddsStrip match={match} odds={odds} myWinner={existing?.predicted_winner ?? (winner || null)} />
        <FormGuide match={match} allMatches={allMatches} />

        {/* 180s */}
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-accent/30 bg-accent/5 px-3 py-2">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide">Number of 180s</p>
            <p className="text-[10px] text-accent">Exact guess = +5 bonus · optional</p>
          </div>
          <div className="flex items-center gap-1">
            <Button type="button" variant="outline" size="icon" className="size-9 border-slate-800" onClick={() => setGuess180s(String(Math.max(0, (n180 ?? 0) - 1)))} aria-label="Fewer 180s">−</Button>
            <Input
              inputMode="numeric"
              className="h-10 w-14 border-slate-800 bg-slate-950 text-center font-display text-xl tabular-nums"
              value={guess180s}
              onChange={(e) => setGuess180s(e.target.value.replace(/\D/g, "").slice(0, 2))}
              placeholder="–"
              aria-label="Number of 180s in match"
            />
            <Button type="button" variant="outline" size="icon" className="size-9 border-slate-800" onClick={() => setGuess180s(String(Math.min(99, (n180 ?? -1) + 1)))} aria-label="More 180s">+</Button>
          </div>
        </div>

        <Button
          className={`mt-4 h-12 w-full font-bold uppercase tracking-wider transition-transform active:scale-[0.98] ${existing ? "bg-emerald-600 text-slate-950 hover:bg-emerald-500" : ""}`}
          onClick={openConfirm}
          disabled={save.isPending}
        >
          {existing ? "✓ Saved — tap to update" : "Lock in prediction"}
        </Button>
        <p className="mt-2 text-center text-[11px] text-muted-foreground">
          🔒 Everyone's picks stay hidden, then reveal at throw-off.
        </p>
      </div>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent className="max-w-[20rem] rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display uppercase">Confirm prediction</AlertDialogTitle>
            <AlertDialogDescription>
              {winnerName} to win {scoreA}–{scoreB} in {matchFormatLabel(match).toLowerCase()} (
              {match.player_a} vs {match.player_b}){guess180s !== "" ? `, with ${guess180s} × 180s` : ""}. You can still edit this until the match starts.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Back</AlertDialogCancel>
            <AlertDialogAction onClick={() => save.mutate()}>Confirm</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function WinnerButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`truncate rounded-lg border px-3 py-3 text-sm font-semibold transition-all active:scale-95 ${
        active
          ? "border-primary bg-primary/20 text-primary"
          : "border-border bg-secondary/40 text-muted-foreground"
      }`}
    >
      {label}
    </button>
  );
}

function FilterChip({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold uppercase tracking-wide transition-colors ${
        active
          ? "border-primary bg-primary/20 text-primary"
          : "border-border bg-secondary/40 text-muted-foreground"
      }`}
    >
      {label}
    </button>
  );
}

function TournamentSection({
  name,
  matches,
  expanded,
  onToggle,
  userId,
  predictions,
  allMatches,
  oddsMap,
}: {
  name: string;
  matches: Match[];
  expanded: boolean;
  onToggle: () => void;
  userId: string | undefined;
  allMatches: Match[];
  oddsMap: Record<string, MatchOddsData>;
  predictions: { match_id: string; predicted_winner: string; score_a: number; score_b: number; guess_180s?: number | null }[];
}) {
  const flagCode = matches[0]?.country ?? guessCountry(name);
  return (
    <section>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-2 rounded-lg border border-border bg-secondary/40 px-3 py-2.5 text-left"
        aria-expanded={expanded}
      >
        <CountryFlag code={flagCode} />
        <span className="min-w-0 flex-1 truncate font-display text-sm font-bold uppercase">
          {name}
        </span>
        <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold text-primary">
          {matches.length}
        </span>
        <ChevronDown
          className={`size-4 shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </button>
      {expanded && (
        <div className="mt-3 space-y-4">
          {matches.map((m) => (
            <PredictionCard
              key={m.id}
              match={m}
              userId={userId}
              existing={predictions.find((p) => p.match_id === m.id)}
              allMatches={allMatches}
              odds={oddsMap[m.id]}
            />
          ))}
        </div>
      )}
    </section>
  );
}
