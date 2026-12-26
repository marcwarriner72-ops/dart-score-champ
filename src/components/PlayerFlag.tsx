import { playerCountryLabel, playerFlagSrc } from "@/lib/player-flags";

/** Small nationality flag next to a player's name; nothing if unknown. */
export function PlayerFlag({ name, className = "" }: { name: string; className?: string }) {
  const src = playerFlagSrc(name);
  if (!src) return null;
  const label = playerCountryLabel(name);
  return (
    <img
      src={src}
      alt={label ?? ""}
      title={label ?? undefined}
      className={`inline-block h-[0.85em] w-[1.275em] shrink-0 rounded-[2px] align-[-0.08em] ${className}`}
    />
  );
}
