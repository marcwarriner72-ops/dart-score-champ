-- 0019: Web Push subscriptions + missing-prediction reminder log.
--
-- Real push (works when the app is closed) needs somewhere to store each
-- device's subscription: the browser gives us an endpoint plus the
-- encryption keys (p256dh / auth) for that device. One row per device —
-- a player with a phone and a laptop has two rows.
--
-- push_reminder_log records one nudge per player per session so the
-- 60-minutes-before reminder is only ever sent once. It is server-only:
-- no client access, the service role writes it.
--
-- NOTE: like 0013 before it, a migration file arriving via GitHub sync
-- is NOT applied by Lovable automatically. Apply this one in Lovable
-- (Lovable AI in Build mode, or paste it into More -> Database ->
-- Manage -> SQL editor) BEFORE publishing the code that uses these
-- tables — the Nudge toggle saves a subscription on switch-on, and
-- the reminder route reads both tables. Next free journal number is
-- 0019 (0018 was the applied copy of the manual start-time protection).

CREATE TABLE public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, DELETE ON public.push_subscriptions TO authenticated;
GRANT ALL ON public.push_subscriptions TO service_role;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own subscriptions read" ON public.push_subscriptions FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "own subscriptions insert" ON public.push_subscriptions FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "own subscriptions delete" ON public.push_subscriptions FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE TABLE public.push_reminder_log (
  user_id uuid NOT NULL,
  session_key text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, session_key)
);
GRANT ALL ON public.push_reminder_log TO service_role;
ALTER TABLE public.push_reminder_log ENABLE ROW LEVEL SECURITY;
