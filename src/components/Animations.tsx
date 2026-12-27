import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { predictionPoints, type Match, type Prediction } from "@/lib/league";

/**
 * Small animation pack (27 Dec 2026): points count-up, leader glow
 * trigger and max-8 confetti. Pure CSS transforms + rAF, no libraries,
 * prefers-reduced-motion respected, never blocks taps.
 */

export const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Stagger helper for card entrances: style={animDelay(2)} etc. */
export const animDelay = (i: number): CSSProperties =>
  ({ "--anim-delay": `${Math.min(i, 8) * 70}ms` }) as CSSProperties;

/** Number that rolls from its previous value to the new one on change. */
export function CountUp({ value, className }: { value: number; className?: string }) {
  const [shown, setShown] = useState(value);
  const prev = useRef(value);
  const raf = useRef<number | null>(null);

  useEffect(() => {
    const from = prev.current;
    prev.current = value;
    if (from === value || reducedMotion()) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const dur = 700;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / dur);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(Math.round(from + (value - from) * eased));
      if (k < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [value]);

  return (
    <span className={className} aria-label={String(value)}>
      {shown}
    </span>
  );
}

const CONFETTI_COLOURS = ["#f5c542", "#4ade80", "#ffffff", "#ff5a5a"];

/**
 * Confetti burst when the signed-in user has scored a max-8
 * (exact score + exact 180s) on a finished match. Once per match
 * per device via localStorage — never on every reload. Only the
 * most recent unseen max-8 celebrates; older ones are marked seen.
 */
export function MaxEightConfetti({
  matches,
  predictions,
  userId,
}: {
  matches: Match[];
  predictions: Prediction[];
  userId: string | undefined;
}) {
  const [burst, setBurst] = useState<string | null>(null);

  const maxEights = useMemo(() => {
    if (!userId) return [];
    return matches
      .filter((m) => m.status === "finished" && m.score_a != null && m.score_b != null)
      .filter(
        (m) => predictionPoints(m, predictions.find((p) => p.match_id === m.id)) === 8,
      )
      .sort((a, b) => b.starts_at.localeCompare(a.starts_at));
  }, [matches, predictions, userId]);

  useEffect(() => {
    if (!userId || maxEights.length === 0 || reducedMotion()) return;
    try {
      const unseen = maxEights.filter(
        (m) => localStorage.getItem(`max8-confetti:${userId}:${m.id}`) !== "1",
      );
      if (unseen.length === 0) return;
      for (const m of unseen) {
        localStorage.setItem(`max8-confetti:${userId}:${m.id}`, "1");
      }
      // Only celebrate a recent one — no confetti for ancient history
      // the first time this ships on a phone.
      const latest = unseen[0];
      if (Date.now() - new Date(latest.starts_at).getTime() > 14 * 24 * 60 * 60 * 1000) return;
      setBurst(latest.id);
      const t = setTimeout(() => setBurst(null), 2400);
      return () => clearTimeout(t);
    } catch {
      // storage unavailable — skip silently
    }
  }, [maxEights, userId]);

  if (!burst) return null;
  return (
    <div className="confetti-layer" aria-hidden>
      <p className="confetti-label">🎯 MAX-8!</p>
      {Array.from({ length: 40 }, (_, i) => (
        <span
          key={i}
          className="confetti-piece"
          style={
            {
              left: `${(i * 37) % 100}%`,
              background: CONFETTI_COLOURS[i % CONFETTI_COLOURS.length],
              animationDelay: `${(i % 10) * 60}ms`,
              "--confetti-drift": `${((i * 53) % 120) - 60}px`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
