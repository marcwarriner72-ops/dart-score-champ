import { useMemo, useState } from "react";
import { ImageDown, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { isPlaceholderMatch, useMatches, type LeaderboardRow, type Match } from "@/lib/league";
import { makePosterImage, makeTableImage, shareOrDownload } from "@/lib/share-images";

/**
 * 12. Share table as picture + 20. Fixture poster button (Marc, 25 Dec 2026).
 * One tap -> WhatsApp-ready PNG via the phone share sheet (download fallback).
 */

const londonDay = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));

const londonTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
  });

const londonDateLabel = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "short",
  });

/** Today's fixtures if there are any, otherwise the next match day's. Actual fixtures/times only. */
export function nextSessionFixtures(matches: Match[]): Match[] {
  const real = matches
    .filter((m) => !m.archived && !isPlaceholderMatch(m))
    .slice()
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const today = londonDay(new Date().toISOString());
  const todays = real.filter((m) => londonDay(m.starts_at) === today);
  if (todays.length) return todays;
  const next = real.find((m) => m.status !== "finished" && new Date(m.starts_at).getTime() > Date.now());
  if (!next) return [];
  const day = londonDay(next.starts_at);
  return real.filter((m) => londonDay(m.starts_at) === day);
}

export function ShareTableButton({
  tournament,
  rows,
  compact = false,
}: {
  tournament: string;
  rows: LeaderboardRow[];
  compact?: boolean;
}) {
  const { data: matches = [] } = useMatches();
  const [busy, setBusy] = useState(false);

  async function onShare() {
    if (!rows.length) return;
    setBusy(true);
    try {
      const next = matches
        .filter(
          (m) =>
            !m.archived &&
            !isPlaceholderMatch(m) &&
            m.status !== "finished" &&
            new Date(m.starts_at).getTime() > Date.now(),
        )
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
      const blob = await makeTableImage({
        tournament,
        rows: rows.map((r) => ({
          name: r.display_name ?? "Player",
          points: r.points ?? 0,
          exact: r.exact_hits ?? 0,
          played: r.predictions_made ?? 0,
        })),
        dateLabel: londonDateLabel(new Date().toISOString()),
        nextLabel: next
          ? `Next: ${next.player_a} v ${next.player_b} ${londonDateLabel(next.starts_at)} ${londonTime(next.starts_at)}`
          : undefined,
      });
      const how = await shareOrDownload(blob, "darts-league-table.png", "Darts Predictor League Table");
      if (how === "downloaded") toast.success("Table picture downloaded — drop it in the group chat");
    } catch {
      toast.error("Could not make the table picture");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" variant="secondary" className={`${compact ? "h-10 text-xs" : "h-11"} w-full gap-1.5 px-2`} disabled={busy || !rows.length} onClick={onShare}>
      <Share2 className="size-4 shrink-0" />
      {busy ? "Making…" : compact ? "Share table" : "Share table as picture"}
    </Button>
  );
}

export function FixturePosterButton({ className = "", compact = false }: { className?: string; compact?: boolean }) {
  const { data: matches = [] } = useMatches();
  const [busy, setBusy] = useState(false);
  const fixtures = useMemo(() => nextSessionFixtures(matches), [matches]);

  async function onShare() {
    if (!fixtures.length) {
      toast.error("No upcoming fixtures to poster yet");
      return;
    }
    setBusy(true);
    try {
      const first = fixtures[0]!;
      const rounds = [...new Set(fixtures.map((m) => m.round).filter(Boolean))];
      const blob = await makePosterImage({
        tournament: first.tournament || "Darts Predictor",
        dateLabel: londonDateLabel(first.starts_at),
        roundLabel: rounds.length === 1 ? rounds[0]! : undefined,
        fixtures: fixtures.map((m) => ({
          time: londonTime(m.starts_at),
          a: m.player_a,
          b: m.player_b,
          note:
            m.status === "finished" && m.score_a != null && m.score_b != null
              ? `${m.score_a}–${m.score_b}`
              : undefined,
        })),
      });
      const how = await shareOrDownload(blob, "darts-fixtures-poster.png", "Darts Fixtures");
      if (how === "downloaded") toast.success("Fixture poster downloaded — drop it in the group chat");
    } catch {
      toast.error("Could not make the fixture poster");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant="secondary"
      className={`${compact ? "h-10 text-xs" : "h-11"} w-full gap-1.5 px-2 ${className}`}
      disabled={busy || !fixtures.length}
      onClick={onShare}
    >
      <ImageDown className="size-4" />
      {busy ? "Making…" : compact ? "Poster" : "Fixture poster for the group chat"}
    </Button>
  );
}
