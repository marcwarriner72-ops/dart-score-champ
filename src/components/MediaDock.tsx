import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Star, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMatches } from "@/lib/league";
import { getMediaFeeds, type MediaItem } from "@/lib/media.functions";

/** Free-to-air public YouTube upload feeds (uploads playlist = channel id with UC → UU). */
export const CHANNELS = [
  { id: "pdc", name: "PDC Darts", src: "https://www.youtube-nocookie.com/embed/videoseries?list=UUmdY6iHqxBXFNpy4mOjxTnw" },
  { id: "sky-news", name: "Sky Sports News", src: "https://www.youtube-nocookie.com/embed/videoseries?list=UUoLrcjPV5PbUrUyXq5mjc_A" },
  { id: "bbc-sport", name: "BBC Sport Highlights", src: "https://www.youtube-nocookie.com/embed/videoseries?list=UUW6-BQWFA70Dyyc7ZpZ9Xlg" },
] as const;

const FAV_KEY = "darts:media-favorite";
const TABS = ["Live", "Highlights", "News", "Rumours"] as const;

function when(at: string) {
  const d = new Date(at);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function FeedList({ items, empty }: { items: MediaItem[]; empty: string }) {
  if (!items.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y divide-border border border-border bg-card">
      {items.map((i) => (
        <li key={i.link}>
          <a href={i.link} target="_blank" rel="noreferrer" className="block px-3 py-2.5">
            <span className="text-sm font-semibold leading-snug">{i.title}</span>
            <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
              {i.source} · {when(i.at)} <ExternalLink className="size-3" />
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

const WATCH = [
  { name: "Sky Sports Darts (ch 407)", tag: "Subscription", note: "Every Worlds session live in the UK. Sky Sports F1 rebrands as Sky Sports Darts for the tournament.", href: "https://www.skysports.com/darts" },
  { name: "NOW Sports", tag: "Subscription", note: "Stream Sky Sports without a Sky box — day or month membership.", href: "https://www.nowtv.com/sports-purchase" },
  { name: "ITV4 / ITVX", tag: "FREE", note: "Free-to-air PDC: World Masters, UK Open, European Championship, Players Championship Finals + World Series (incl. Bahrain Masters). Not the Worlds — that's Sky-only in the UK.", href: "https://www.itv.com/watch" },
  { name: "PDC TV", tag: "Subscription", note: "Official PDC streaming: European Tour, Players Championships and more (UK Worlds rights sit with Sky).", href: "https://video.pdc.tv" },
  { name: "MODUS Super Series (YouTube)", tag: "FREE", note: "Free live darts most weeks on YouTube/Pluto TV between the majors.", href: "https://www.youtube.com/results?search_query=MODUS+Super+Series+live" },
  { name: "PDC YouTube", tag: "FREE", note: "Official highlights of every Worlds session, usually by next day.", href: "https://www.youtube.com/@OfficialPDC" },
];

export function MediaDock() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Live");
  const [favorite, setFavorite] = useState("");
  const [active, setActive] = useState("");
  const [feeds, setFeeds] = useState<Record<string, MediaItem[]>>({ pdc: [], news: [], talk: [] });
  const { data: matches } = useMatches();
  useEffect(() => {
    const f = localStorage.getItem(FAV_KEY) ?? "";
    setFavorite(f);
    setActive(f);
    getMediaFeeds().then(setFeeds).catch(() => {});
  }, []);
  function onFavorite(id: string) {
    setFavorite(id);
    localStorage.setItem(FAV_KEY, id);
  }
  const current = CHANNELS.find((c) => c.id === active) ?? CHANNELS.find((c) => c.id === favorite) ?? CHANNELS[0];
  const today = new Date().toDateString();
  const todays = (matches ?? []).filter(
    (m) => new Date(m.starts_at).toDateString() === today && !m.player_a.startsWith("Winner"),
  );
  const upcoming = (matches ?? [])
    .filter((m) => new Date(m.starts_at).getTime() > Date.now() && !m.player_a.startsWith("Winner"))
    .slice(0, 6);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-4 gap-1" role="tablist" aria-label="Media sections">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`min-h-11 rounded-md text-sm font-bold ${tab === t ? "bg-primary text-primary-foreground" : "bg-card border border-border"}`}
          >
            {t === "Live" ? "🔴 Live" : t === "Highlights" ? "🎬 Clips" : t === "News" ? "📰 News" : "🗣️ Talk"}
          </button>
        ))}
      </div>

      {tab === "Live" && (
        <div className="space-y-3">
          <section className="border border-border bg-card p-3">
            <h2 className="font-bold">🎯 On today</h2>
            {todays.length ? (
              <ul className="mt-1 space-y-1 text-sm">
                {todays.map((m) => (
                  <li key={m.id} className="flex justify-between gap-2">
                    <span>{m.player_a} v {m.player_b}</span>
                    <b>{new Date(m.starts_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</b>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No fixtures in the app today — next up below.</p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">Worlds sessions: Sky Sports Darts / NOW in the UK (no free-to-air Worlds coverage). Coverage checked 27 Dec 2026 — check listings on the day.</p>
          </section>
          <section className="space-y-2">
            <h2 className="font-bold">📺 Where to watch (UK)</h2>
            {WATCH.map((w) => (
              <a key={w.name} href={w.href} target="_blank" rel="noreferrer" className="block border border-border bg-card p-3">
                <span className="flex items-center justify-between gap-2">
                  <b className="text-sm">{w.name}</b>
                  <span className={`rounded px-1.5 py-0.5 text-[11px] font-extrabold ${w.tag === "FREE" ? "bg-green-600 text-white" : "bg-muted text-muted-foreground"}`}>{w.tag}</span>
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{w.note}</span>
              </a>
            ))}
          </section>
          <section className="border border-border bg-card p-3 text-sm">
            <h2 className="font-bold">📅 What's on next</h2>
            <ul className="mt-1 space-y-1">
              {upcoming.map((m) => (
                <li key={m.id} className="flex justify-between gap-2">
                  <span>{m.player_a} v {m.player_b}</span>
                  <span className="text-muted-foreground">{new Date(m.starts_at).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>
                </li>
              ))}
              <li className="pt-1 text-muted-foreground">Bahrain Darts Masters 14–15 Jan (ITV4 free) · Premier League from 4 Feb, Glasgow (Sky)</li>
            </ul>
            <div className="mt-2 flex gap-2">
              <Link to="/pdc-calendar" className="rounded-md bg-primary px-3 py-2 text-sm font-bold text-primary-foreground">Calendar</Link>
              <Link to="/premier-league" className="rounded-md border border-border px-3 py-2 text-sm font-bold">Premier League</Link>
              <Link to="/pdc-players" className="rounded-md border border-border px-3 py-2 text-sm font-bold">Players</Link>
            </div>
          </section>
        </div>
      )}

      {tab === "Highlights" && (
        <div className="space-y-3">
          <div className="aspect-video w-full border-2 border-border bg-muted">
            <iframe key={current.id} title={current.name} src={current.src} className="size-full" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen loading="lazy" />
          </div>
          <ul className="divide-y divide-border border border-border bg-card">
            {CHANNELS.map((c) => (
              <li key={c.id} className={`flex items-center gap-2 px-2 ${c.id === current.id ? "bg-primary/10" : ""}`}>
                <button type="button" onClick={() => setActive(c.id)} className="min-h-12 flex-1 text-left text-sm font-semibold" aria-current={c.id === current.id}>{c.name}</button>
                <Button variant="ghost" size="icon" aria-label={favorite === c.id ? `${c.name} is your default` : `Make ${c.name} your default`} aria-pressed={favorite === c.id} onClick={() => onFavorite(favorite === c.id ? "" : c.id)}>
                  <Star className={favorite === c.id ? "fill-primary text-primary" : "text-muted-foreground"} />
                </Button>
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-2 gap-2 text-sm font-bold">
            <a className="border border-border bg-card p-3" href="https://www.pdc.tv/videos/browse?category=highlights" target="_blank" rel="noreferrer">🎬 PDC highlights hub</a>
            <a className="border border-border bg-card p-3" href="https://www.youtube.com/@OfficialPDC" target="_blank" rel="noreferrer">▶️ PDC on YouTube</a>
            <a className="border border-border bg-card p-3" href="https://www.youtube.com/results?search_query=Online+Darts" target="_blank" rel="noreferrer">🎤 Online Darts interviews</a>
            <a className="border border-border bg-card p-3" href="https://www.skysports.com/darts" target="_blank" rel="noreferrer">📺 Sky Sports Darts</a>
          </div>
          <p className="text-xs text-muted-foreground">Star a channel to open it by default. Streams come from the broadcasters' free public channels.</p>
        </div>
      )}

      {tab === "News" && (
        <div className="space-y-3">
          <h2 className="font-bold">📰 Official PDC news</h2>
          <FeedList items={feeds.pdc} empty="PDC feed unavailable right now — try again shortly." />
          <h2 className="font-bold">🌍 Around the darts world</h2>
          <FeedList items={feeds.news} empty="News feed unavailable right now — try again shortly." />
        </div>
      )}

      {tab === "Rumours" && (
        <div className="space-y-3">
          <section className="border border-amber-500/60 bg-amber-500/10 p-3 text-sm">
            <b>🗣️ Talk, not fact.</b> Everything here is speculation and pundit chat from the sources shown — Premier League line-up watch, draw talk, form and equipment chat. Nothing is confirmed until the PDC says so.
          </section>
          <section className="border border-border bg-card p-3 text-sm">
            <h2 className="font-bold">🏆 Premier League line-up watch</h2>
            <p className="mt-1 text-muted-foreground">The 2027 line-up is announced after the Worlds final (3 Jan). Top four in the Order of Merit qualify automatically; the rest are PDC/Sky wildcards — that's where the rumours live until then. Night 1: 4 Feb, Glasgow.</p>
            <Link to="/premier-league" className="mt-2 inline-block rounded-md bg-primary px-3 py-2 font-bold text-primary-foreground">Premier League nights</Link>
          </section>
          <FeedList items={feeds.talk} empty="Talk feed unavailable right now — try again shortly." />
          <div className="grid grid-cols-2 gap-2 text-sm font-bold">
            <a className="border border-border bg-card p-3" href="https://dartsnews.com" target="_blank" rel="noreferrer">🗞️ DartsNews.com</a>
            <a className="border border-border bg-card p-3" href="https://www.youtube.com/results?search_query=Online+Darts" target="_blank" rel="noreferrer">🎤 Online Darts</a>
          </div>
        </div>
      )}
    </div>
  );
}
