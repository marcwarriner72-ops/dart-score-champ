import { useEffect, useState } from "react";
import { Timer } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { CountryFlag } from "@/components/CountryFlag";
import { Button } from "@/components/ui/button";
import { getNextDartsEvent } from "@/lib/sportsdb.functions";
import { formatDate, isPlaceholderMatch, matchFormatLabel, type Match } from "@/lib/league";
import { PlayerFlag } from "@/components/PlayerFlag";
import { OddsStrip, useMatchOdds } from "@/components/OddsForm";


function parts(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    mins: Math.floor((total % 3600) / 60),
    secs: total % 60,
  };
}

/** Live countdown panel to the next fixture that hasn't thrown off yet. */
export function NextFixtureCountdown({ matches, myWinner }: { matches: Match[]; myWinner?: string | null }) {
  const { data: oddsMap = {} } = useMatchOdds(matches);
  const [now, setNow] = useState(() => Date.now());
  const fetchNextEvent = useServerFn(getNextDartsEvent);

  const { data: liveEvent } = useQuery({
    queryKey: ["next-darts-event", "thesportsdb"],
    queryFn: () => fetchNextEvent(),
    staleTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const next = matches
    .filter(
      (m) =>
        m.status === "upcoming" &&
        !isPlaceholderMatch(m) &&
        new Date(m.starts_at).getTime() > now,
    )
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];

  if (!next) {
    if (!liveEvent) {
      return (
        <section className="panel p-4">
          <div className="flex items-center gap-2">
            <Timer className="size-4 text-accent" />
            <h2 className="font-display text-xl font-bold uppercase">Next fixture</h2>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            Nothing scheduled yet — the countdown starts when the next match is added.
          </p>
        </section>
      );
    }

    const t = parts(new Date(liveEvent.startsAt).getTime() - now);
    return (
      <section className="panel p-4">
        <div className="flex items-center gap-2">
          <Timer className="size-4 text-accent" />
          <h2 className="font-display text-xl font-bold uppercase">Next competition</h2>
        </div>
        <p className="mt-2 flex items-center gap-1.5 font-display text-lg font-bold uppercase">
          <CountryFlag code={liveEvent.country} tournament={liveEvent.name} />
          <span className="truncate">{liveEvent.name}</span>
        </p>
        <p className="text-xs text-muted-foreground">
          {formatDate(liveEvent.startsAt)}
          {liveEvent.venue ? ` · ${liveEvent.venue}` : " · no fixtures added yet"}
        </p>
        <div className="mt-3 grid grid-cols-4 gap-2">
          <Unit value={t.days} label="Days" />
          <Unit value={t.hours} label="Hrs" />
          <Unit value={t.mins} label="Min" />
          <Unit value={t.secs} label="Sec" />
        </div>
      </section>
    );
  }



  const { days, hours, mins, secs } = parts(new Date(next.starts_at).getTime() - now);
  const meta = [
    formatDate(next.starts_at),
    next.tournament,
    next.round,
    next.session ? `${next.session} session` : null,
    matchFormatLabel(next),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className="panel p-4" aria-label="Next fixture countdown">
      <div className="flex items-center gap-2">
        <Timer className="size-4 text-accent" />
        <h2 className="font-display text-xl font-bold uppercase">Next fixture</h2>
        <span className="ml-auto text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          Picks lock at throw-off
        </span>
      </div>
      <p className="mt-2 font-display text-lg font-bold uppercase">
        <PlayerFlag name={next.player_a} /> {next.player_a}{" "}
        <span className="text-accent">vs</span> <PlayerFlag name={next.player_b} /> {next.player_b}
      </p>
      <p className="text-xs text-muted-foreground">{meta}</p>
      <OddsStrip match={next} odds={oddsMap[next.id]} myWinner={myWinner} compact />
      <div className="mt-3 grid grid-cols-4 gap-2">
        <Unit value={days} label="Days" />
        <Unit value={hours} label="Hrs" />
        <Unit value={mins} label="Min" />
        <Unit value={secs} label="Sec" />
      </div>
      <Button asChild variant="secondary" className="mt-3 h-10 w-full">
        <Link to="/predict">Make your prediction</Link>
      </Button>
    </section>
  );
}

function Unit({ value, label }: { value: number; label: string }) {
  return (
    <div className="rounded-lg bg-secondary/50 py-2 text-center">
      <p className="font-display text-2xl font-bold text-gradient-gold tabular-nums">
        {String(value).padStart(2, "0")}
      </p>
      <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
        {label}
      </p>
    </div>
  );
}
