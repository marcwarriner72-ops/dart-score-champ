import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { Input } from "@/components/ui/input";
import { playerFlag, usePdcPlayers, usePlayerPortrait, type PdcPlayer } from "@/lib/pdc-players";

export const Route = createFileRoute("/_authenticated/pdc-players")({
  head: () => ({
    meta: [
      { title: "PDC Players · Darts Predictor League" },
      { name: "description", content: "Directory of top PDC players with nicknames, flags and Order of Merit rankings." },
      { property: "og:title", content: "PDC Players · Darts Predictor League" },
      { property: "og:description", content: "Directory of top PDC players with nicknames, flags and Order of Merit rankings." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PdcPlayersPage,
});

function PdcPlayersPage() {
  const { data = [], isLoading } = usePdcPlayers();
  const [q, setQ] = useState("");
  const list = data.filter((p) => `${p.name} ${p.nickname ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <AppShell title="PDC Players" subtitle="Order of Merit directory">
      <Input placeholder="Search name or nickname…" value={q} onChange={(e) => setQ(e.target.value)} className="mb-2 h-10" />
      <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        {isLoading ? "Loading players…" : `${list.length} players · tap a card for their Wikipedia page`}
      </p>
      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 pb-4 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="aspect-[4/5] animate-pulse rounded-2xl bg-primary/10" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No players match “{q}”.</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 pb-4 sm:grid-cols-3 lg:grid-cols-4">
          {list.map((p) => <PlayerCard key={p.player_id} p={p} />)}
        </div>
      )}
    </AppShell>
  );
}

function PlayerCard({ p }: { p: PdcPlayer }) {
  const { data: src } = usePlayerPortrait(p.wiki_title);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const showPhoto = !!src && !failed;
  const initials = p.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const card = (
    <div className="relative aspect-[4/5] overflow-hidden rounded-2xl border border-primary/30 bg-gradient-to-b from-primary/25 via-background to-background shadow-lg">
      {/* Initials sit behind the photo, so a missing/slow portrait
          never shows broken-image alt text. */}
      <div className="absolute inset-0 flex items-center justify-center font-display text-6xl text-primary/50">
        {initials}
      </div>
      {showPhoto ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-500 ${loaded ? "opacity-100" : "opacity-0"}`}
        />
      ) : null}
      {p.merit_ranking ? (
        <span className="absolute left-2 top-2 rounded-md bg-primary px-2 py-0.5 font-display text-lg tabular-nums text-primary-foreground shadow">
          #{p.merit_ranking}
        </span>
      ) : null}
      {p.country_code ? (
        <span className="absolute right-2 top-2 rounded-md bg-background/60 px-1.5 py-0.5 text-xl leading-none backdrop-blur-sm" role="img" aria-label={p.country_code}>
          {playerFlag(p.country_code)}
        </span>
      ) : null}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background/85 to-transparent p-3 pt-10">
        <p className="truncate font-display text-xl leading-none">{p.name}</p>
        {p.nickname ? <p className="mt-1 truncate text-xs font-semibold italic text-primary">“{p.nickname}”</p> : null}
      </div>
    </div>
  );
  return p.wiki_title ? (
    <a href={`https://en.wikipedia.org/wiki/${encodeURIComponent(p.wiki_title)}`} target="_blank" rel="noreferrer" aria-label={`${p.name} on Wikipedia`}>
      {card}
    </a>
  ) : (
    card
  );
}
