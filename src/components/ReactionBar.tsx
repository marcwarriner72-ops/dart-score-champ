import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { getReactions, toggleReaction, REACTION_EMOJIS } from "@/lib/reactions.functions";

/**
 * Emoji reactions (27) on a finished result (`match:<id>`) or a
 * revealed pick (`pick:<predictionId>`). One shared query fetches
 * every reaction once; tapping toggles your own (tap same emoji to
 * remove, different emoji to swap). Server enforces lock/finished
 * rules, so this bar is only rendered where reactions are open.
 */
export function ReactionBar({ target, label }: { target: string; label: string }) {
  const queryClient = useQueryClient();
  const fetchReactions = useServerFn(getReactions);
  const toggle = useServerFn(toggleReaction);
  const { data, isError } = useQuery({
    queryKey: ["reactions"],
    queryFn: () => fetchReactions(),
    staleTime: 30_000,
    refetchInterval: 30_000,
  });
  const entry = data?.reactions?.[target];
  const counts = entry?.counts ?? {};
  const mine = entry?.mine ?? null;

  const [floats, setFloats] = useState<{ id: number; emoji: string }[]>([]);
  const react = useMutation({
    mutationFn: (emoji: (typeof REACTION_EMOJIS)[number]) =>
      toggle({ data: { target, emoji } }),
    onSuccess: (res) => queryClient.setQueryData(["reactions"], res),
    onError: () => toast.error("Couldn't save reaction"),
  });

  // Admin reactions switch: OFF hides buttons and counts everywhere.
  // Wait for the state before first paint so an OFF bar never flashes.
  if (data?.enabled === false) return null;
  if (!data && !isError) return null;

  return (
    <div className="flex flex-wrap items-center gap-1" aria-label={`Reactions to ${label}`}>
      {REACTION_EMOJIS.map((emoji) => {
        const n = counts[emoji] ?? 0;
        const active = mine === emoji;
        return (
          <button
            key={emoji}
            type="button"
            aria-label={`React ${emoji} to ${label}`}
            aria-pressed={active}
            disabled={react.isPending}
            onClick={() => {
              const id = Date.now() + Math.random();
              setFloats((f) => [...f, { id, emoji }]);
              setTimeout(() => setFloats((f) => f.filter((x) => x.id !== id)), 1200);
              react.mutate(emoji);
            }}
            className={`relative flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-xs transition-transform active:scale-90 ${
              active
                ? "border-primary bg-primary/20"
                : n > 0
                  ? "border-border bg-secondary/70"
                  : "border-transparent opacity-50 hover:opacity-100"
            }`}
          >
            {floats.filter((f) => f.emoji === emoji).map((f) => (
              <span key={f.id} className="reaction-float" aria-hidden>{f.emoji}</span>
            ))}
            <span>{emoji}</span>
            {n > 0 && <span className="text-[10px] font-bold tabular-nums">{n}</span>}
          </button>
        );
      })}
    </div>
  );
}
