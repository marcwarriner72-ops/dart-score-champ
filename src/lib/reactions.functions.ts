import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Reactions (27) + banter chat extras (28), Marc 25 Dec 2026.
 *
 * No new tables: there is no SQL/DDL route available (Supabase
 * Management token expired), so — exactly like the join code — this
 * stores small JSON events in the existing api_usage_log table
 * (job = "reaction_v1" / "pinned_message" / "max8_post", payload in
 * `mode`, latest row wins). All reads/writes go through these
 * authenticated server functions with the service client, so the log
 * itself is never exposed to browsers.
 *
 * Fairness: a reaction on a rival's pick is only accepted once that
 * match has locked (starts_at passed) or finished; a reaction on a
 * result only once the match is finished. Checked server-side here,
 * not just hidden in the UI.
 */

export const REACTION_EMOJIS = ["👏", "🤡", "🔥", "😂", "🎯"] as const;

type ReactionEvent = { t: string; u: string; e: string; on: boolean };

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function logEvent(job: string, payload: unknown) {
  const db = await admin();
  const { error } = await db
    .from("api_usage_log")
    .insert({ job, mode: JSON.stringify(payload), calls: 0 });
  if (error) throw new Error("Could not save");
}

async function readEvents(job: string, limit = 5000): Promise<unknown[]> {
  const db = await admin();
  // Paginate: PostgREST caps one response at 1000 rows, so a bare
  // .limit(5000) silently dropped the newest reaction events.
  const rows: { mode: string | null }[] = [];
  for (let from = 0; from < limit; from += 1000) {
    const { data, error } = await db
      .from("api_usage_log")
      .select("mode")
      .eq("job", job)
      .order("logged_at", { ascending: true })
      .range(from, Math.min(from + 999, limit - 1));
    if (error || !data) return [];
    rows.push(...(data as { mode: string | null }[]));
    if (data.length < 1000) break;
  }
  const out: unknown[] = [];
  for (const row of rows) {
    if (!row.mode) continue;
    try {
      out.push(JSON.parse(row.mode));
    } catch {
      /* ignore malformed rows */
    }
  }
  return out;
}

/** Latest state per (target, user): target -> { counts, mine } */
function aggregate(events: ReactionEvent[], myId: string) {
  const latest = new Map<string, ReactionEvent>();
  for (const ev of events) {
    if (!ev || typeof ev.t !== "string" || typeof ev.u !== "string") continue;
    latest.set(`${ev.t}|${ev.u}`, ev);
  }
  const byTarget: Record<string, { counts: Record<string, number>; mine: string | null }> = {};
  for (const ev of latest.values()) {
    if (!ev.on) continue;
    const entry = (byTarget[ev.t] ??= { counts: {}, mine: null });
    entry.counts[ev.e] = (entry.counts[ev.e] ?? 0) + 1;
    if (ev.u === myId) entry.mine = ev.e;
  }
  return byTarget;
}

/**
 * Admin reactions switch (Marc, 27 Dec 2026): stored in api_usage_log
 * (job = "reactions_toggle", mode on/off, latest row wins, default ON),
 * same pattern as the live-scores switch. OFF hides every reaction
 * button/count and the server rejects new reactions; existing reaction
 * data is kept untouched and reappears when switched back ON.
 */
async function reactionsEnabled(): Promise<boolean> {
  try {
    const db = await admin();
    const { data, error } = await db
      .from("api_usage_log")
      .select("mode")
      .eq("job", "reactions_toggle")
      .order("logged_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data?.mode) return true; // default ON
    return data.mode !== "off";
  } catch {
    return true;
  }
}

/** Signed-in players: are reactions switched on? (chat UI gate) */
export const getReactionsEnabled = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    return { enabled: await reactionsEnabled() };
  });

export const getReactions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    if (!(await reactionsEnabled())) return { enabled: false, reactions: {} };
    const events = (await readEvents("reaction_v1")) as ReactionEvent[];
    return { enabled: true, reactions: aggregate(events, context.userId) };
  });

const targetSchema = z
  .string()
  .regex(/^(match|pick):[0-9a-f-]{36}$/i, "Bad reaction target");

export const toggleReaction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ target: targetSchema, emoji: z.enum(REACTION_EMOJIS) }))
  .handler(async ({ context, data }) => {
    if (!(await reactionsEnabled())) throw new Error("Reactions are switched off");
    const db = await admin();
    const [kind, id] = data.target.split(":");
    if (kind === "match") {
      const { data: match } = await db
        .from("matches")
        .select("id,status")
        .eq("id", id)
        .maybeSingle();
      if (!match || match.status !== "finished")
        throw new Error("Reactions open once the result is in");
    } else {
      const { data: pick } = await db
        .from("predictions")
        .select("id,match_id")
        .eq("id", id)
        .maybeSingle();
      if (!pick) throw new Error("Pick not found");
      const { data: match } = await db
        .from("matches")
        .select("id,status,starts_at")
        .eq("id", pick.match_id)
        .maybeSingle();
      const locked =
        match &&
        (match.status === "finished" || new Date(match.starts_at).getTime() <= Date.now());
      if (!locked) throw new Error("Picks stay hidden until throw-off");
    }
    const events = (await readEvents("reaction_v1")) as ReactionEvent[];
    const mine = aggregate(events, context.userId)[data.target]?.mine ?? null;
    const on = mine !== data.emoji;
    await logEvent("reaction_v1", {
      t: data.target,
      u: context.userId,
      e: data.emoji,
      on,
    } satisfies ReactionEvent);
    const after = (await readEvents("reaction_v1")) as ReactionEvent[];
    return { enabled: true, reactions: aggregate(after, context.userId) };
  });

async function requireAdmin(context: {
  supabase: {
    rpc: (
      fn: string,
      args: Record<string, unknown>,
    ) => PromiseLike<{ data: unknown; error: unknown }>;
  };
  userId: string;
}) {
  const { data: isAdmin, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (error || !isAdmin) throw new Error("Admins only");
}

/** Admin-only: are reactions switched on? */
export const getReactionsToggle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    return { enabled: await reactionsEnabled() };
  });

/** Admin-only: reactions kill switch — off hides + rejects, data kept. */
export const setReactionsToggle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ enabled: z.boolean() }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const db = await admin();
    const { error } = await db
      .from("api_usage_log")
      .insert({ job: "reactions_toggle", mode: data.enabled ? "on" : "off", calls: 0 });
    if (error) throw new Error("Could not save the reactions switch");
    return { enabled: data.enabled };
  });

export const CHAT_REACTION_EMOJIS = ["👍", "❤️", "😂", "👏", "🤡", "🔥", "😮", "🎯"] as const;

/**
 * Banter-chat message reaction, routed through the server so the
 * Admin switch rejects new chat reactions too (previously the chat
 * page wrote message_reactions directly). Tap same emoji to remove,
 * different emoji to swap — same behaviour as before.
 */
export const toggleMessageReaction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({ messageId: z.string().uuid(), emoji: z.enum(CHAT_REACTION_EMOJIS) }),
  )
  .handler(async ({ context, data }) => {
    if (!(await reactionsEnabled())) throw new Error("Reactions are switched off");
    const db = await admin();
    const { data: message } = await db
      .from("messages")
      .select("id")
      .eq("id", data.messageId)
      .maybeSingle();
    if (!message) throw new Error("Message not found");
    const { data: mine } = await db
      .from("message_reactions")
      .select("id,emoji")
      .eq("message_id", data.messageId)
      .eq("user_id", context.userId)
      .maybeSingle();
    const res = mine
      ? mine.emoji === data.emoji
        ? await db.from("message_reactions").delete().eq("id", mine.id)
        : await db.from("message_reactions").update({ emoji: data.emoji }).eq("id", mine.id)
      : await db
          .from("message_reactions")
          .insert({ message_id: data.messageId, user_id: context.userId, emoji: data.emoji });
    if (res.error) throw new Error("Could not save reaction");
    return { ok: true };
  });

/** Pinned chat message (28): admin pins one message, shown atop chat. */
export const getPinnedMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const events = (await readEvents("pinned_message", 200)) as { id: string | null }[];
    const last = events[events.length - 1];
    return { messageId: last?.id ?? null };
  });

export const setPinnedMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ messageId: z.string().uuid().nullable() }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    await logEvent("pinned_message", { id: data.messageId });
    return { messageId: data.messageId };
  });

/**
 * Auto-post to banter chat when someone hits a max-8 (28): exact
 * score (3) + exact 180s (+5). Called by Admin after saving a
 * result. Idempotent: a signature of match+player+score+180s is
 * logged, so re-saving the same result never double-posts. If a
 * result is corrected to a different score that still maxes, that
 * is a new signature and posts again; the old post stays (Marc can
 * delete it in chat). Admin-only.
 */
export const announceMaxEights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ matchId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const db = await admin();
    const { data: match } = await db
      .from("matches")
      .select("id,player_a,player_b,score_a,score_b,total_180s,status")
      .eq("id", data.matchId)
      .maybeSingle();
    if (!match || match.status !== "finished" || match.score_a == null || match.score_b == null)
      return { posted: 0 };
    const { data: picks } = await db
      .from("predictions")
      .select("user_id,predicted_winner,score_a,score_b,guess_180s")
      .eq("match_id", data.matchId);
    const actual = match.score_a > match.score_b ? "a" : "b";
    const maxed = (picks ?? []).filter(
      (p: {
        predicted_winner: string;
        score_a: number;
        score_b: number;
        guess_180s: number | null;
      }) =>
        p.predicted_winner === actual &&
        p.score_a === match.score_a &&
        p.score_b === match.score_b &&
        match.total_180s != null &&
        p.guess_180s === match.total_180s,
    );
    if (maxed.length === 0) return { posted: 0 };
    const done = new Set(
      ((await readEvents("max8_post", 1000)) as { sig: string }[]).map((e) => e.sig),
    );
    const { data: profiles } = await db.from("profiles").select("id,display_name");
    const nameOf = (id: string) =>
      (profiles ?? []).find((p: { id: string }) => p.id === id)?.display_name ?? "Someone";
    const winner = actual === "a" ? match.player_a : match.player_b;
    let posted = 0;
    for (const p of maxed) {
      const sig = `${match.id}:${p.user_id}:${match.score_a}-${match.score_b}:${match.total_180s}`;
      if (done.has(sig)) continue;
      const content = `🎯 ${nameOf(p.user_id).toUpperCase()} MAXED IT — ${winner} ${match.score_a}–${match.score_b}, ${match.total_180s}×180s. Perfect pick, 8 points! 🔥`;
      const { error } = await db
        .from("messages")
        .insert({ user_id: context.userId, content, image_path: null });
      if (error) continue;
      await logEvent("max8_post", { sig });
      posted += 1;
    }
    return { posted };
  });
