import { useMemo } from "react";
import { Share2 } from "lucide-react";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import {
  bonus180s,
  predictionPoints,
  useMatches,
  useProfiles,
  useTournamentLeaderboard,
  useTournaments,
  useVisiblePredictions,
} from "@/lib/league";

const short = (n: string) =>
  n.replace(" Allah Warriner", "").replace("Board Bomber ", "").replace("JOSH", "Josh");
const clamp = (v: number) => Math.max(50, Math.min(97, Math.round(v)));
const dayKey = (iso: string) =>
  new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/London" });

export type PlayerCard = {
  id: string;
  name: string;
  avatar: string | null | undefined;
  points: number;
  played: number;
  exact: number;
  bonus: number;
  titles: number;
  ovr: number;
  exa: number;
  eye: number;
  bot: number;
  form: number;
  tro: number;
};

/**
 * Suggestion 38: FIFA-style player cards. Every rating is computed live
 * from finished matches in the current tournament (titles from completed
 * tournaments) — nothing hardcoded.
 * EXA exact-score rate · EYE 180-bonus rate · BOT winner calls in
 * one-set-margin matches · FORM points over the last 3 match days ·
 * TRO past titles. OVR is the weighted average.
 */
export function usePlayerCards(): PlayerCard[] {
  const { data: matches = [] } = useMatches();
  const { data: preds = [] } = useVisiblePredictions();
  const { data: profiles = [] } = useProfiles();
  const { data: tournaments = [] } = useTournaments();
  const { data: standings = [] } = useTournamentLeaderboard();

  return useMemo(() => {
    const current =
      tournaments.find((t) => t.is_active)?.tournament ?? tournaments[0]?.tournament ?? "";
    const finished = matches.filter(
      (m) => (m.tournament || "Other") === current && m.status === "finished" && m.score_a != null && m.score_b != null,
    );
    const byId = new Map(finished.map((m) => [m.id, m]));
    const graded = preds.filter((p) => byId.has(p.match_id));
    const days = [...new Set(finished.map((m) => dayKey(m.starts_at)))].sort();
    const recentDays = new Set(days.slice(-3));

    const titles = new Map<string, number>();
    for (const t of tournaments.filter(
      (t) => !t.is_active && t.finished_count >= t.match_count && t.match_count > 1,
    )) {
      const rows = standings
        .filter((s) => s.tournament === t.tournament)
        .sort((a, b) => (b.points ?? 0) - (a.points ?? 0));
      if (rows[0]?.user_id) titles.set(rows[0].user_id, (titles.get(rows[0].user_id) ?? 0) + 1);
    }

    const ids = [...new Set(graded.map((p) => p.user_id))];
    const raw = ids.map((id) => {
      const mine = graded.filter((p) => p.user_id === id);
      let points = 0, exact = 0, bonus = 0, close = 0, closeWon = 0, formPts = 0;
      for (const p of mine) {
        const m = byId.get(p.match_id)!;
        const pts = predictionPoints(m, p) ?? 0;
        points += pts;
        if (recentDays.has(dayKey(m.starts_at))) formPts += pts;
        const actual = m.score_a! > m.score_b! ? "a" : "b";
        if (p.predicted_winner === actual && p.score_a === m.score_a && p.score_b === m.score_b) exact++;
        if (bonus180s(m, p) > 0) bonus++;
        if (Math.abs(m.score_a! - m.score_b!) === 1) {
          close++;
          if (p.predicted_winner === actual) closeWon++;
        }
      }
      const prof = (profiles as { id: string; display_name: string | null; avatar_url?: string | null }[])
        .find((p) => p.id === id);
      return {
        id, name: prof?.display_name ?? "Player", avatar: prof?.avatar_url,
        points, played: mine.length, exact, bonus, close, closeWon, formPts,
        titles: titles.get(id) ?? 0,
      };
    });
    const bestForm = Math.max(1, ...raw.map((r) => r.formPts));
    return raw
      .map((r) => {
        const exa = clamp(55 + (r.played ? (r.exact / r.played) * 110 : 0));
        const eye = clamp(55 + (r.played ? (r.bonus / r.played) * 320 : 0));
        const bot = clamp(45 + (r.close ? (r.closeWon / r.close) * 55 : 25));
        const form = clamp(58 + (r.formPts / bestForm) * 37);
        const tro = clamp(60 + r.titles * 7);
        const ovr = clamp(exa * 0.3 + eye * 0.2 + bot * 0.2 + form * 0.2 + tro * 0.1);
        return { ...r, exa, eye, bot, form, tro, ovr };
      })
      .sort((a, b) => b.ovr - a.ovr || b.points - a.points);
  }, [matches, preds, profiles, tournaments, standings]);
}

async function shareCard(card: PlayerCard) {
  const c = document.createElement("canvas");
  c.width = 720; c.height = 1000;
  const x = c.getContext("2d")!;
  const g = x.createLinearGradient(0, 0, 0, 1000);
  g.addColorStop(0, "#14532d"); g.addColorStop(1, "#020617");
  x.fillStyle = g; x.fillRect(0, 0, 720, 1000);
  x.strokeStyle = "#facc15"; x.lineWidth = 10; x.strokeRect(24, 24, 672, 952);
  x.fillStyle = "#facc15"; x.textAlign = "center";
  x.font = "900 150px Arial"; x.fillText(String(card.ovr), 360, 230);
  x.font = "700 34px Arial"; x.fillText("OVERALL", 360, 285);
  x.fillStyle = "#ffffff"; x.font = "900 64px Arial";
  x.fillText(short(card.name).toUpperCase(), 360, 390);
  x.font = "400 32px Arial"; x.fillStyle = "#cbd5e1";
  x.fillText(`${card.points} pts · ${card.exact} exact · ${card.titles} title${card.titles === 1 ? "" : "s"}`, 360, 450);
  const rows: [string, number][] = [
    ["EXA Exact", card.exa], ["EYE 180 Eye", card.eye], ["BOT Bottle", card.bot],
    ["FORM", card.form], ["TRO Trophies", card.tro],
  ];
  rows.forEach(([label, v], i) => {
    const y = 560 + i * 82;
    x.textAlign = "left"; x.fillStyle = "#ffffff"; x.font = "700 40px Arial";
    x.fillText(label, 90, y);
    x.textAlign = "right"; x.fillStyle = "#facc15"; x.font = "900 48px Arial";
    x.fillText(String(v), 630, y);
  });
  x.textAlign = "center"; x.fillStyle = "#94a3b8"; x.font = "400 26px Arial";
  x.fillText("The Lads Dart Predictor", 360, 945);
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/png"));
  if (!blob) return;
  const file = new File([blob], `${short(card.name)}-player-card.png`, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: `${short(card.name)} player card` }).catch(() => {});
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
    URL.revokeObjectURL(a.href);
  }
}

export function PlayerCards() {
  const cards = usePlayerCards();
  if (cards.length === 0) return null;
  return (
    <section className="mt-6" aria-label="Player cards">
      <h2 className="font-display text-xl font-bold uppercase tracking-wide">🃏 Player cards</h2>
      <p className="mb-3 text-[11px] text-muted-foreground">
        Ratings from this tournament: EXA exact scores · EYE 180 bonuses · BOT close matches ·
        FORM last 3 days · TRO titles. Tap share to send a card to the group.
      </p>
      <div className="flex snap-x gap-3 overflow-x-auto pb-2">
        {cards.map((card) => (
          <article
            key={card.id}
            className="w-44 shrink-0 snap-start rounded-2xl border-2 border-amber-400/60 bg-gradient-to-b from-emerald-950 via-slate-950 to-black p-3 text-center shadow-xl"
          >
            <div className="flex items-start justify-between">
              <div className="text-left leading-none">
                <p className="font-display text-4xl font-black text-amber-300">{card.ovr}</p>
                <p className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground">Overall</p>
              </div>
              <button
                type="button"
                onClick={() => shareCard(card)}
                aria-label={`Share ${short(card.name)}'s player card`}
                className="rounded-full border border-amber-400/50 p-1.5 text-amber-300 active:scale-95"
              >
                <Share2 className="size-4" />
              </button>
            </div>
            <PlayerAvatar path={card.avatar} name={card.name} className="mx-auto mt-1 size-20 ring-2 ring-amber-400/70" />
            <p className="mt-2 truncate font-display text-lg font-bold uppercase">{short(card.name)}</p>
            <p className="text-[11px] text-muted-foreground">
              {card.points} pts · {card.exact} exact · 🏆 {card.titles}
            </p>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-left text-sm font-bold">
              {([["EXA", card.exa], ["EYE", card.eye], ["BOT", card.bot], ["FORM", card.form], ["TRO", card.tro]] as const).map(
                ([label, v]) => (
                  <div key={label} className="flex justify-between">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="text-amber-200">{v}</dd>
                  </div>
                ),
              )}
            </dl>
          </article>
        ))}
      </div>
    </section>
  );
}
