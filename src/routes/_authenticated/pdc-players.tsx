import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { Input } from "@/components/ui/input";
import { playerFlag, usePdcPlayers, usePlayerPortrait, type PdcPlayer } from "@/lib/pdc-players";

export const Route = createFileRoute("/_authenticated/pdc-players")({
  head: () => ({
    meta: [
      { title: "PDC Players · Darts Predictor League" },
      { name: "description", content: "Top 64 PDC players with photos, nicknames, flags and Order of Merit rankings." },
      { property: "og:title", content: "PDC Players · Darts Predictor League" },
      { property: "og:description", content: "Top 64 PDC players with photos, nicknames, flags and Order of Merit rankings." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PdcPlayersPage,
});

function openWiki(p: PdcPlayer) {
  if (p.wiki_title) {
    window.open(`https://en.wikipedia.org/wiki/${encodeURIComponent(p.wiki_title)}`, "_blank", "noreferrer");
  }
}

function PdcPlayersPage() {
  const { data = [], isLoading } = usePdcPlayers();
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<PdcPlayer | null>(null);
  const lastTap = useRef<{ id: string; at: number }>({ id: "", at: 0 });
  const list = data.filter((p) => `${p.name} ${p.nickname ?? ""}`.toLowerCase().includes(q.toLowerCase()));

  // Tap enlarges; a second tap on the same player within 350ms is a
  // double-tap and opens their Wikipedia page instead.
  const handleTap = (p: PdcPlayer) => {
    const now = Date.now();
    if (lastTap.current.id === p.player_id && now - lastTap.current.at < 350) {
      lastTap.current = { id: "", at: 0 };
      openWiki(p);
      return;
    }
    lastTap.current = { id: p.player_id, at: now };
    setSelected(p);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSelected(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <AppShell title="PDC Players" subtitle="Top 64 · Order of Merit">
      <Input placeholder="Search name or nickname…" value={q} onChange={(e) => setQ(e.target.value)} className="mb-2 h-10" />
      <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        {isLoading ? "Loading players…" : `${list.length} players · tap to enlarge · double-tap for Wikipedia`}
      </p>
      {isLoading ? (
        <div className="grid grid-cols-8 gap-1.5 pb-4">
          {Array.from({ length: 32 }).map((_, i) => (
            <div key={i} className="aspect-[3/4] animate-pulse rounded-lg bg-primary/10" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No players match “{q}”.</p>
      ) : (
        <div className="grid grid-cols-8 gap-1.5 pb-4">
          {list.map((p) => (
            <PlayerTile key={p.player_id} p={p} onTap={() => handleTap(p)} />
          ))}
        </div>
      )}
      {selected ? (
        <EnlargedPlayer
          p={selected}
          onClose={() => setSelected(null)}
          onDoubleTap={() => openWiki(selected)}
        />
      ) : null}
    </AppShell>
  );
}

function PlayerPhoto({ p, className }: { p: PdcPlayer; className: string }) {
  const { data: src } = usePlayerPortrait(p.wiki_title);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const initials = p.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  return (
    <>
      <div className="absolute inset-0 flex items-center justify-center font-display text-primary/50" style={{ fontSize: "1.4rem" }}>
        {initials}
      </div>
      {src && !failed ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"} ${className}`}
        />
      ) : null}
    </>
  );
}

function PlayerTile({ p, onTap }: { p: PdcPlayer; onTap: () => void }) {
  return (
    <button
      type="button"
      onClick={onTap}
      aria-label={`${p.name}, ranked ${p.merit_ranking ?? "unranked"}`}
      className="relative aspect-[3/4] overflow-hidden rounded-lg border border-primary/25 bg-gradient-to-b from-primary/25 via-background to-background text-left shadow transition-transform active:scale-95"
    >
      <PlayerPhoto p={p} className="" />
      {p.merit_ranking ? (
        <span className="absolute left-0.5 top-0.5 rounded bg-primary px-1 font-display text-[11px] leading-tight tabular-nums text-primary-foreground shadow">
          {p.merit_ranking}
        </span>
      ) : null}
      <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-background via-background/80 to-transparent px-1 pb-0.5 pt-3 text-[9px] font-bold leading-tight">
        {p.name.split(" ").slice(-1)[0]}
      </span>
    </button>
  );
}

function EnlargedPlayer({
  p,
  onClose,
  onDoubleTap,
}: {
  p: PdcPlayer;
  onClose: () => void;
  onDoubleTap: () => void;
}) {
  const lastTap = useRef(0);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-6 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="relative aspect-[3/4] w-full max-w-xs overflow-hidden rounded-3xl border-2 border-primary/50 bg-gradient-to-b from-primary/25 via-background to-background shadow-2xl"
        onClick={(e) => {
          e.stopPropagation();
          const now = Date.now();
          if (now - lastTap.current < 350) onDoubleTap();
          lastTap.current = now;
        }}
        onMouseLeave={onClose}
        role="presentation"
      >
        <PlayerPhoto p={p} className="" />
        {p.merit_ranking ? (
          <span className="absolute left-3 top-3 rounded-md bg-primary px-2 py-0.5 font-display text-2xl tabular-nums text-primary-foreground shadow">
            #{p.merit_ranking}
          </span>
        ) : null}
        {p.country_code ? (
          <span className="absolute right-3 top-3 rounded-md bg-background/60 px-1.5 py-0.5 text-2xl leading-none backdrop-blur-sm" role="img" aria-label={p.country_code}>
            {playerFlag(p.country_code)}
          </span>
        ) : null}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background/85 to-transparent p-4 pt-12">
          <p className="font-display text-3xl uppercase leading-none">{p.name}</p>
          {p.nickname ? <p className="mt-1 text-sm font-semibold italic text-primary">“{p.nickname}”</p> : null}
          <p className="mt-2 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
            Double-tap for Wikipedia · tap away to close
          </p>
        </div>
      </div>
    </div>
  );
}
