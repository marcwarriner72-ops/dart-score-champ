import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bell, BellOff } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/league";
import {
  getPushSubscription,
  getVapidPublicKey,
  pushSupported,
  subscribeForPush,
  unsubscribeFromPush,
} from "@/lib/web-push";
import { deletePushSubscription, savePushSubscription } from "@/lib/push-subscriptions.functions";
import { setRemindersEnabled } from "@/lib/reminders";

export const PUSH_PRESETS = [
  "📢 New fixtures are LIVE! Get your predictions in.",
  "⚠️ Time is ticking! The darts start soon — have you made your picks?",
  "🏆 Game shot! Results are loaded and the league table has been updated.",
] as const;

const SEEN_KEY = "darts:last-alert";

function useOptIn() {
  const { data: user } = useSession();
  const uid = user?.id;
  return useQuery({
    queryKey: ["push-opt-in", uid], enabled: !!uid,
    queryFn: async () => {
      if (!uid) return false;
      const { data, error } = await supabase.from("push_opt_ins").select("enabled").eq("user_id", uid).maybeSingle();
      if (error) throw error;
      return data?.enabled ?? false;
    },
  });
}

/**
 * Opt-in toggle shown in My Profile & Settings.
 *
 * Switching on creates a real Web Push subscription on this device
 * (service worker + VAPID) and saves it on the server, so the
 * missing-predictions nudge can reach the player even when the app is
 * closed. Switching off removes the subscription on the device and
 * deletes every stored subscription for the player.
 *
 * If this browser cannot do Web Push (unsupported browser, or the app's
 * push keys have not been added yet) the toggle falls back to the old
 * local-only opt-in — reminders still fire while the app is open.
 */
export function useNudgeSettings() {
  const qc = useQueryClient();
  const { data: user } = useSession();
  const { data: enabled = false, isPending, isError } = useOptIn();
  const toggle = useMutation({
    mutationFn: async (next: boolean) => {
      if (!user) throw new Error("Please sign in to change Nudge reminders");
      if (next) {
        if (pushSupported() && getVapidPublicKey()) {
          // Real push: subscribe this device, then save the subscription.
          // Any failure here is a real error — the toggle stays off.
          const subscription = await subscribeForPush();
          await savePushSubscription({ data: subscription });
        } else {
          // No Web Push on this device yet: keep the local-only opt-in
          // and say so plainly instead of pretending push works.
          if (!pushSupported()) {
            toast("This browser can't do push when the app is closed — you'll still get reminders while the app is open.");
          } else {
            toast("Push notifications aren't set up yet — you'll still get reminders while the app is open.");
          }
          if (typeof Notification !== "undefined" && Notification.permission === "default") await Notification.requestPermission();
        }
      } else {
        // Switching off: remove this device's subscription and every
        // stored subscription for the player. Best-effort on the device
        // side — the server delete is what stops the nudges.
        await unsubscribeFromPush();
        try {
          await deletePushSubscription();
        } catch {
          /* server rows already gone — the toggle still switches off */
        }
      }
      const { error } = await supabase.from("push_opt_ins").upsert({ user_id: user.id, enabled: next, updated_at: new Date().toISOString() });
      if (error) throw error;
      return next;
    },
    onSuccess: (next) => { qc.setQueryData(["push-opt-in", user?.id], next); toast.success(next ? "Nudge reminders on" : "Nudge reminders off"); qc.invalidateQueries({ queryKey: ["push-opt-in"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  return { enabled, disabled: !user || isPending || isError || toggle.isPending, setEnabled: (next: boolean) => toggle.mutate(next) };
}

export function PushOptIn() {
  const { enabled, disabled, setEnabled } = useNudgeSettings();
  return (
    <div className="flex items-center justify-between gap-3 border border-border bg-card p-3">
      <div className="min-w-0"><p className="text-sm font-bold">Nudge reminders</p><p className="text-xs text-muted-foreground">Get a nudge 60 minutes before the darts start if you haven&apos;t predicted yet — even when the app is closed.</p></div>
      <Button variant={enabled ? "default" : "outline"} aria-pressed={enabled} disabled={disabled} onClick={() => setEnabled(!enabled)} className="shrink-0 gap-2">
        {enabled ? <Bell /> : <BellOff />}{enabled ? "On" : "Off"}
      </Button>
    </div>
  );
}

/** Mounted once in the app shell: shows new admin alerts to opted-in players. */
export function usePushListener() {
  const { data: enabled = false } = useOptIn();
  const { data: latest } = useQuery({
    queryKey: ["push-latest"], enabled, refetchInterval: 20000,
    queryFn: async () => (await supabase.from("push_alerts").select("id,message,created_at").order("created_at", { ascending: false }).limit(1).maybeSingle()).data,
  });
  useEffect(() => {
    if (!enabled || !latest) return;
    const seen = localStorage.getItem(SEEN_KEY);
    localStorage.setItem(SEEN_KEY, latest.id);
    if (!seen || seen === latest.id) return; // first load just records the baseline
    toast(latest.message);
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification("Darts Predictor League", { body: latest.message });
    } catch { /* some mobile browsers only allow notifications from a service worker */ }
  }, [enabled, latest]);

  // Players who opted in before Web Push existed have the flag but no
  // subscription. If this device can do push and permission is already
  // granted, subscribe silently once so they start getting real nudges
  // without having to toggle off and on. Never prompts, never throws.
  useEffect(() => {
    if (!enabled || !pushSupported() || !getVapidPublicKey()) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    let cancelled = false;
    (async () => {
      try {
        const existing = await getPushSubscription();
        if (existing || cancelled) return;
        const subscription = await subscribeForPush();
        if (!cancelled) await savePushSubscription({ data: subscription });
      } catch {
        /* stays local-only until the player toggles — nothing breaks */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);
}

/** Admin blast panel with the three preset alerts. */
export function PushAdmin() {
  const { data: count } = useQuery({
    queryKey: ["push-opt-count"],
    queryFn: async () => (await supabase.from("push_opt_ins").select("user_id", { count: "exact", head: true }).eq("enabled", true)).count ?? 0,
  });
  const send = useMutation({
    mutationFn: async (message: string) => { const { error } = await supabase.from("push_alerts").insert({ message }); if (error) throw error; },
    onSuccess: () => toast.success("Alert sent to opted-in players"),
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <section className="panel mt-6 space-y-2 p-4">
      <h3 className="font-display text-2xl">Nudge players</h3>
      <p className="text-sm text-muted-foreground">{count ?? 0} players have alerts switched on.</p>
      {PUSH_PRESETS.map((m) => <Button key={m} variant="outline" className="h-auto w-full justify-start whitespace-normal py-3 text-left" disabled={send.isPending} onClick={() => send.mutate(m)}>{m}</Button>)}
    </section>
  );
}

const PROMPT_DISMISSED_KEY = "darts:notify-prompt-dismissed";
const PROMPT_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * One-tap notifications prompt, shown in the app shell.
 *
 * Browsers won't let any site turn notifications on by default — every
 * player has to tap Allow once on their own phone. This banner makes
 * that a single tap on opening the app instead of hunting through
 * Quick Settings: "Turn on" requests permission, subscribes this
 * device for push nudges, switches the nudge opt-in on, and turns
 * Match Reminders on too. "Not now" snoozes it for a week. It never
 * shows once nudges are on, on browsers that can't do push, or when
 * notifications are blocked in the browser (only the player can undo
 * that, in their browser settings).
 */
export function NotificationPrompt() {
  const qc = useQueryClient();
  const { data: user } = useSession();
  const { data: optIn = false, isPending } = useOptIn();
  const [ready, setReady] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!pushSupported() || !getVapidPublicKey()) return;
    if (typeof Notification === "undefined" || Notification.permission === "denied") return;
    const last = Number(localStorage.getItem(PROMPT_DISMISSED_KEY) ?? 0);
    if (Date.now() - last < PROMPT_SNOOZE_MS) return;
    setReady(true);
  }, []);

  if (!user || isPending || optIn || !ready || dismissed) return null;

  async function turnOn() {
    if (!user) return;
    setBusy(true);
    try {
      const subscription = await subscribeForPush();
      await savePushSubscription({ data: subscription });
      const { error } = await supabase
        .from("push_opt_ins")
        .upsert({ user_id: user.id, enabled: true, updated_at: new Date().toISOString() });
      if (error) throw error;
      setRemindersEnabled(true);
      qc.setQueryData(["push-opt-in", user.id], true);
      qc.invalidateQueries({ queryKey: ["push-opt-in"] });
      toast.success("Match reminders on");
    } catch (e) {
      toast.error((e as Error).message);
      // If they blocked notifications at the browser prompt, stop asking.
      if (typeof Notification !== "undefined" && Notification.permission === "denied") setDismissed(true);
    } finally {
      setBusy(false);
    }
  }

  function notNow() {
    localStorage.setItem(PROMPT_DISMISSED_KEY, String(Date.now()));
    setDismissed(true);
  }

  return (
    <div className="mx-4 mt-3 flex items-center gap-3 border-2 border-border bg-card p-3 sm:mx-6" role="region" aria-label="Turn on notifications">
      <Bell className="size-6 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold">Turn on match reminders</p>
        <p className="text-xs text-muted-foreground">Get a nudge before the darts start if you haven&apos;t predicted — even when the app is closed.</p>
      </div>
      <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
        <Button size="sm" disabled={busy} onClick={turnOn}>Turn on</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={notNow}>Not now</Button>
      </div>
    </div>
  );
}
