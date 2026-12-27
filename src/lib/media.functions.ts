import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Sports Media Pack feeds (Marc, 27 Dec 2026): free RSS only —
 * official PDC news + Google News darts queries for wider news and
 * talk/rumours. Server-side cached 45 min, silent-fail per feed,
 * headlines link out to the original. No paid APIs, no scraping.
 */
export type MediaItem = { title: string; link: string; source: string; at: string };

const FEEDS: { key: string; url: string; source: string }[] = [
  { key: "pdc", url: "https://www.pdc.tv/rss.xml", source: "PDC (official)" },
  {
    key: "news",
    url: "https://news.google.com/rss/search?q=darts%20PDC%20when%3A2d&hl=en-GB&gl=GB&ceid=GB%3Aen",
    source: "Google News",
  },
  {
    key: "talk",
    url: "https://news.google.com/rss/search?q=%22Premier%20League%20darts%22%20line-up%20OR%20darts%20rumour%20OR%20darts%20speculation%20when%3A7d&hl=en-GB&gl=GB&ceid=GB%3Aen",
    source: "Google News",
  },
];

let cache: { at: number; data: Record<string, MediaItem[]> } | null = null;
const TTL = 45 * 60 * 1000;

function clean(s: string) {
  return s
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/<[^>]+>/g, "")
    .trim();
}

function parse(xml: string, fallbackSource: string): MediaItem[] {
  const items: MediaItem[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1];
    const title = clean(b.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "");
    const link = clean(b.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? "");
    const at = clean(b.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? "");
    const src = clean(b.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] ?? "") || fallbackSource;
    if (title && link.startsWith("http")) items.push({ title, link, source: src, at });
    if (items.length >= 15) break;
  }
  return items;
}

export const getMediaFeeds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    if (cache && Date.now() - cache.at < TTL) return cache.data;
    const data: Record<string, MediaItem[]> = { pdc: [], news: [], talk: [] };
    await Promise.all(
      FEEDS.map(async (f) => {
        try {
          const r = await fetch(f.url, {
            headers: { "user-agent": "Mozilla/5.0 (compatible; LadsDartsPredictor/1.0)" },
            signal: AbortSignal.timeout(8000),
          });
          if (r.ok) data[f.key] = parse(await r.text(), f.source);
        } catch {
          /* silent-fail per feed */
        }
      }),
    );
    // Keep last good copy if everything failed.
    if (Object.values(data).every((v) => v.length === 0) && cache) return cache.data;
    cache = { at: Date.now(), data };
    return data;
  });
