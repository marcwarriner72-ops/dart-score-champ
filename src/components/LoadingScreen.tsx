import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { isPlaceholderMatch } from "@/lib/league";

/** Minimum time the splash holds on a cold start (Marc likes it to hold briefly). */
export const SPLASH_MS = 1500;
/** Hard cap: the app is entered by then even if live data is slow. */
const SPLASH_MAX_MS = 2200;
const FADE_MS = 350;

const ROUND_LABELS: Record<string, string> = {
  "first round": "ROUND 1",
  "second round": "ROUND 2",
  "third round": "ROUND 3",
  "fourth round": "ROUND 4",
  "quarter-finals": "QUARTER-FINALS",
  "quarter finals": "QUARTER-FINALS",
  "semi-finals": "SEMI-FINALS",
  "semi finals": "SEMI-FINALS",
  final: "THE FINAL",
};

function roundLabel(round: string | null, tournament: string | null) {
  const key = (round ?? "").trim().toLowerCase();
  if (ROUND_LABELS[key]) return ROUND_LABELS[key];
  if (round?.trim()) return round.trim().toUpperCase();
  return (tournament ?? "").trim().toUpperCase();
}

function dayLabel(iso: string) {
  const d = new Date(iso);
  const weekday = d.toLocaleDateString("en-GB", { weekday: "long" }).toUpperCase();
  const rest = d
    .toLocaleDateString("en-GB", { day: "numeric", month: "short" })
    .toUpperCase();
  return `${weekday} ${rest}`;
}

/** Shorten a display name for the leader line, e.g. "Marc Allah Warriner" -> "MARC". */
function shortName(name: string) {
  const parts = name.trim().split(/\s+/);
  // Nickname-style names ("Board Bomber Bradwell") read better in full.
  return (parts.length > 2 && parts[0].length > 4 ? name.trim() : parts[0]).toUpperCase();
}

type SplashInfo = { roundLine: string; leaderLine: string };

async function fetchSplashInfo(): Promise<SplashInfo | null> {
  // Matches that started within the last few hours still count as "now"
  // (a session in progress), so the line doesn't jump a round mid-session.
  const since = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
  const { data: matches, error } = await supabase
    .from("matches")
    .select("player_a, player_b, round, tournament, starts_at, status")
    .neq("status", "finished")
    .gte("starts_at", since)
    .order("starts_at", { ascending: true })
    .limit(40);
  if (error || !matches?.length) return null;

  const next = matches.find((m) => !isPlaceholderMatch(m)) ?? matches[0];
  const label = roundLabel(next.round, next.tournament);
  const roundLine = label ? `${label} — ${dayLabel(next.starts_at)}` : dayLabel(next.starts_at);

  let leaderLine = "";
  if (next.tournament) {
    const { data: rows } = await supabase
      .from("tournament_leaderboard")
      .select("display_name, points")
      .eq("tournament", next.tournament)
      .order("points", { ascending: false })
      .limit(1);
    const leader = rows?.[0];
    if (leader?.display_name && leader.points != null) {
      leaderLine = `LEAGUE LEADER: ${shortName(leader.display_name)} ${leader.points}`;
    }
  }
  return { roundLine, leaderLine };
}

/** Big static dartboard (SVG, crisp at any size) with three darts in the treble 20. */
function SplashDartboard() {
  const order = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const seg = (i: number, r1: number, r2: number) => {
    const a1 = ((i * 18 - 99) * Math.PI) / 180;
    const a2 = (((i + 1) * 18 - 99) * Math.PI) / 180;
    const p = (r: number, a: number) => `${100 + r * Math.cos(a)} ${100 + r * Math.sin(a)}`;
    return `M ${p(r1, a1)} L ${p(r2, a1)} A ${r2} ${r2} 0 0 1 ${p(r2, a2)} L ${p(r1, a2)} A ${r1} ${r1} 0 0 0 ${p(r1, a1)} Z`;
  };
  const dark = "oklch(0.16 0.01 260)";
  const light = "oklch(0.9 0.04 90)";
  const red = "oklch(0.55 0.21 27)";
  const green = "oklch(0.55 0.16 150)";
  // Treble 20 sits at the top of the board, around (100, 47).
  const darts = [
    { x: 96, y: 49, angle: -24, flight: red },
    { x: 101, y: 45, angle: -8, flight: green },
    { x: 105, y: 50, angle: 10, flight: red },
  ];
  return (
    <svg viewBox="0 0 200 200" className="size-full drop-shadow-[0_18px_35px_rgba(0,0,0,0.65)]" aria-hidden="true">
      <circle cx="100" cy="100" r="99" fill={dark} />
      <circle cx="100" cy="100" r="99" fill="none" stroke="oklch(0.35 0.02 160)" strokeWidth="1.5" />
      {order.map((n, i) => {
        const odd = i % 2 === 0;
        return (
          <g key={n}>
            <path d={seg(i, 9, 50)} fill={odd ? dark : light} />
            <path d={seg(i, 50, 56)} fill={odd ? red : green} />
            <path d={seg(i, 56, 78)} fill={odd ? dark : light} />
            <path d={seg(i, 78, 84)} fill={odd ? red : green} />
            <text
              x={100 + 92 * Math.cos(((i * 18 - 90) * Math.PI) / 180)}
              y={100 + 92 * Math.sin(((i * 18 - 90) * Math.PI) / 180) + 3}
              fontSize="9"
              fontWeight="700"
              textAnchor="middle"
              fill={light}
            >
              {n}
            </text>
          </g>
        );
      })}
      <circle cx="100" cy="100" r="9" fill={green} />
      <circle cx="100" cy="100" r="4" fill={red} />
      {darts.map((d, i) => (
        <g key={i} transform={`translate(${d.x} ${d.y}) rotate(${d.angle})`}>
          <line x1="0" y1="0" x2="0" y2="-34" stroke="oklch(0.8 0.01 260)" strokeWidth="2.4" strokeLinecap="round" />
          <polygon points="0,-34 -7,-48 0,-43 7,-48" fill={d.flight} />
          <circle cx="0" cy="0" r="1.8" fill="oklch(0.85 0.01 260)" />
        </g>
      ))}
    </svg>
  );
}

/**
 * Cold-start splash in the design Marc picked: dartboard centre under a
 * spotlight, app name above, live next-round and league-leader lines below,
 * thin green loading bar. Holds ~1.5s, fades into the app, tap to skip.
 * Live lines fill in when the data lands; if it never does, the splash is
 * still just name + board + bar and leaves on the hard timeout.
 */
export function LoadingScreen({ onComplete }: { onComplete: () => void }) {
  const [progress, setProgress] = useState(0);
  const [info, setInfo] = useState<SplashInfo | null>(null);
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(false);

  const finish = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    setProgress(100);
    setLeaving(true);
    window.setTimeout(onComplete, FADE_MS);
  }, [onComplete]);

  useEffect(() => {
    const started = Date.now();
    let dataReady = false;
    fetchSplashInfo()
      .then((result) => {
        if (result) setInfo(result);
      })
      .catch(() => {})
      .finally(() => {
        dataReady = true;
      });

    const iv = window.setInterval(() => {
      const elapsed = Date.now() - started;
      setProgress(Math.min(100, Math.round((elapsed / SPLASH_MS) * 100)));
      // Leave once the minimum hold is up and data has had its chance,
      // but never stay past the hard cap.
      if ((elapsed >= SPLASH_MS && dataReady) || elapsed >= SPLASH_MAX_MS) {
        window.clearInterval(iv);
        finish();
      }
    }, 45);
    return () => window.clearInterval(iv);
  }, [finish]);

  return (
    <div
      role="status"
      aria-label="Loading The Lads Dart Predictor"
      onClick={finish}
      className={`dark fixed inset-0 z-[9999] flex select-none flex-col items-center justify-between overflow-hidden text-white transition-opacity duration-300 motion-reduce:transition-none ${
        leaving ? "opacity-0" : "opacity-100"
      }`}
      style={{
        background:
          "radial-gradient(ellipse 90% 55% at 50% 38%, oklch(0.32 0.07 155) 0%, oklch(0.18 0.04 160) 45%, oklch(0.08 0.02 160) 100%)",
      }}
    >
      <div className="flex w-full flex-col items-center px-6 pt-[max(2.5rem,env(safe-area-inset-top))]">
        <h1 className="font-display text-center text-5xl leading-[0.95] tracking-[0.08em] drop-shadow-[0_2px_10px_rgba(0,0,0,0.6)] sm:text-6xl">
          THE LADS
          <br />
          DART PREDICTOR
        </h1>
      </div>

      <div className="relative flex w-[min(78vw,340px)] items-center justify-center">
        <div
          className="pointer-events-none absolute inset-[-18%] rounded-full"
          style={{
            background:
              "radial-gradient(circle, oklch(0.85 0.12 150 / 0.28) 0%, transparent 65%)",
          }}
          aria-hidden="true"
        />
        <SplashDartboard />
      </div>

      <div className="flex w-full flex-col items-center gap-1.5 px-6 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
        <div
          className={`flex min-h-14 flex-col items-center gap-1 transition-opacity duration-300 motion-reduce:transition-none ${
            info ? "opacity-100" : "opacity-0"
          }`}
          aria-live="polite"
        >
          {info?.roundLine && (
            <span className="font-display text-center text-2xl tracking-[0.12em] text-emerald-300">
              {info.roundLine}
            </span>
          )}
          {info?.leaderLine && (
            <span className="text-center text-sm font-bold uppercase tracking-[0.22em] text-white/85">
              {info.leaderLine}
            </span>
          )}
        </div>
        <div className="mt-3 h-1 w-56 overflow-hidden rounded-full bg-white/15">
          <div
            className="h-full rounded-full bg-emerald-400 transition-[width] duration-100 ease-linear motion-reduce:transition-none"
            style={{ width: `${progress}%` }}
          />
        </div>
        <span className="mt-1 text-[10px] font-semibold uppercase tracking-[0.3em] text-white/45">
          Loading
        </span>
      </div>
    </div>
  );
}
