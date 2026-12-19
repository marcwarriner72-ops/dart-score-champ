import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, MapPin, Trophy } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { usePlayerPortrait } from "@/lib/pdc-players";
import { PREMIER_LEAGUE_2027, type PremierLeagueNight } from "@/lib/premier-league";

export const Route = createFileRoute("/_authenticated/premier-league")({
  head: () => ({
    meta: [
      { title: "Premier League · Darts Predictor League" },
      { name: "description", content: "BetMGM Premier League Darts 2027 — all 17 nights, venues, dates and fixtures." },
      { property: "og:title", content: "Premier League · Darts Predictor League" },
      { property: "og:description", content: "BetMGM Premier League Darts 2027 — all 17 nights, venues, dates and fixtures." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PremierLeaguePage,
});

function nightLabel(n: PremierLeagueNight) {
  return n.finals ? "Finals Night" : `Night ${n.night}`;
}

function formatNightDate(iso: string) {
  return new Date(`${iso}T19:00:00`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function countdown(iso: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(`${iso}T00:00:00`);
  const days = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return "Played";
  if (days === 0) return "Tonight";
  if (days === 1) return "Tomorrow";
  if (days < 14) return `In ${days} days`;
  return `In ${Math.round(days / 7)} weeks`;
}

function PremierLeaguePage() {
  const nights = PREMIER_LEAGUE_2027;
  const todayIso = new Date().toISOString().slice(0, 10);
  const nextIdx = Math.max(0, nights.findIndex((n) => n.date >= todayIso));
  const [idx, setIdx] = useState(nextIdx === -1 ? nights.length - 1 : nextIdx);
  const night = nights[idx]!;
  const barRef = useRef<HTMLDivElement>(null);
  const touchX = useRef<number | null>(null);

  // Keep the selected pill in view in the floating bar.
  useEffect(() => {
    barRef.current
      ?.querySelector<HTMLElement>(`[data-night="${idx}"]`)
      ?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [idx]);

  const go = (dir: 1 | -1) => setIdx((i) => Math.min(nights.length - 1, Math.max(0, i + dir)));

  return (
    <AppShell title="Premier League" subtitle="BetMGM Premier League 2027">
      {/* Floating swipeable night bar */}
      <div className="sticky top-2 z-20 -mx-1 mb-4 rounded-2xl border border-primary/30 bg-background/85 p-1.5 shadow-lg backdrop-blur-md">
        <div
          ref={barRef}
          className="flex snap-x snap-mandatory gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {nights.map((n, i) => (
            <button
              key={n.night}
              data-night={i}
              onClick={() => setIdx(i)}
              className={`shrink-0 snap-center whitespace-nowrap rounded-xl px-3.5 py-2 font-display text-base uppercase tracking-wide transition-colors ${
                i === idx
                  ? "bg-primary text-primary-foreground shadow"
                  : "bg-primary/10 text-muted-foreground hover:bg-primary/20 hover:text-foreground"
              }`}
            >
              {n.finals ? "★ Finals" : `Night ${n.night}`}
            </button>
          ))}
        </div>
      </div>

      <div
        onTouchStart={(e) => (touchX.current = e.touches[0]!.clientX)}
        onTouchEnd={(e) => {
          if (touchX.current === null) return;
          const dx = e.changedTouches[0]!.clientX - touchX.current;
          if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1);
          touchX.current = null;
        }}
      >
        {/* Night header */}
        <div className="panel overflow-hidden border-primary/30">
          <div className="bg-gradient-to-br from-primary/30 via-background to-background p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-widest text-primary">
                  {night.finals ? "Play-Offs" : `League phase · ${night.night} of 16`}
                </p>
                <h2 className="font-display text-4xl uppercase leading-none">{nightLabel(night)}</h2>
              </div>
              <span className="rounded-md bg-primary px-2 py-1 text-xs font-black uppercase tracking-widest text-primary-foreground">
                {countdown(night.date)}
              </span>
            </div>
            <VenuePhoto night={night} />
            <div className="mt-4 space-y-1.5 text-sm">
              <p className="flex items-center gap-2">
                <MapPin className="size-4 shrink-0 text-primary" />
                <span className="font-bold">{night.city}</span>
                <span className="text-muted-foreground">· {night.venue}</span>
              </p>
              <p className="flex items-center gap-2">
                <CalendarDays className="size-4 shrink-0 text-primary" />
                {formatNightDate(night.date)}
              </p>
            </div>
            <div className="mt-4 flex items-center justify-between">
              <button
                onClick={() => go(-1)}
                disabled={idx === 0}
                className="flex items-center gap-1 rounded-lg bg-primary/10 px-2.5 py-1.5 text-xs font-bold uppercase tracking-wide disabled:opacity-30"
              >
                <ChevronLeft className="size-4" /> Prev
              </button>
              <span className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                Swipe for nights
              </span>
              <button
                onClick={() => go(1)}
                disabled={idx === nights.length - 1}
                className="flex items-center gap-1 rounded-lg bg-primary/10 px-2.5 py-1.5 text-xs font-bold uppercase tracking-wide disabled:opacity-30"
              >
                Next <ChevronRight className="size-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Fixtures */}
        <h3 className="mb-2 mt-5 flex items-center gap-2 font-display text-2xl uppercase">
          <Trophy className="size-5 text-primary" /> Fixtures
        </h3>
        {night.fixtures?.length ? (
          <div className="space-y-2 pb-2">
            {night.fixtures.map((f) => (
              <div key={f.label} className="panel border-primary/20 p-3">
                <p className="text-[10px] font-bold uppercase tracking-widest text-primary">{f.label}</p>
                <p className="mt-1 font-display text-xl leading-tight">
                  {f.a} <span className="text-sm text-muted-foreground">v</span> {f.b}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-2 pb-2">
            {(night.finals
              ? ["Semi-final 1", "Semi-final 2", "Final"]
              : ["Quarter-final 1", "Quarter-final 2", "Quarter-final 3", "Quarter-final 4", "Semi-finals", "Final"]
            ).map((label) => (
              <div key={label} className="panel border-dashed border-primary/25 p-3">
                <p className="text-[10px] font-bold uppercase tracking-widest text-primary">{label}</p>
                <p className="mt-1 font-display text-xl leading-tight text-muted-foreground">
                  {night.finals ? "Top four from the league phase" : "Players TBC"}
                </p>
              </div>
            ))}
            <p className="px-1 pt-1 text-xs text-muted-foreground">
              {night.finals
                ? "The top four after Night 16 in Sheffield meet at The O2 for the title."
                : "Line-up confirmed after the World Championship — fixtures land here once each night's draw is announced."}
            </p>
          </div>
        )}

        {/* Format strip */}
        <div className="panel mb-4 mt-3 border-primary/20 p-3 text-xs leading-relaxed text-muted-foreground">
          <span className="font-bold uppercase tracking-widest text-primary">2027 format · </span>
          A 10-player field, 8 playing each league night in a knockout — everyone sits out three of the first 15
          nights. Luke Littler defends the title, with Luke Humphries headlining the roadshow. Top four after
          Sheffield go to Finals Night at The O2.
        </div>
      </div>
    </AppShell>
  );
}

/** Venue photo from the arena's Wikipedia page, under the countdown chip. */
function VenuePhoto({ night }: { night: PremierLeagueNight }) {
  const { data: src } = usePlayerPortrait(night.venueWiki);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [night.venueWiki]);
  if (!src || failed) return null;
  return (
    <div className="relative mt-3 overflow-hidden rounded-xl border border-primary/25">
      <img
        src={src}
        alt=""
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className={`h-44 w-full object-cover transition-opacity duration-500 ${loaded ? "opacity-100" : "opacity-0"}`}
      />
      <span className="absolute bottom-2 left-2 rounded-md bg-background/70 px-2 py-0.5 text-[11px] font-bold uppercase tracking-widest backdrop-blur-sm">
        {night.venue} · {night.city}
      </span>
    </div>
  );
}
