import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import heroImage from "@/assets/auth-hero.jpg";
import { useServerFn } from "@tanstack/react-start";
import { verifyJoinCode } from "@/lib/join-code.functions";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in — Darts Predictor League" },
      { name: "description", content: "Sign in or create your account to submit darts predictions." },
      { property: "og:title", content: "Sign in — Darts Predictor League" },
      { property: "og:description", content: "Sign in to submit your darts predictions." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const verifyCode = useServerFn(verifyJoinCode);
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data.user) navigate({ to: "/dashboard", replace: true });
    });
  }, [navigate]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === "signup") {
        const { ok } = await verifyCode({ data: { code: joinCode } });
        if (!ok) {
          toast.error("That join code isn't right — ask Marc for the join code.");
          return;
        }
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: window.location.origin,
            data: { display_name: displayName.trim() },
          },
        });
        if (error) throw error;
        if (data.session) {
          navigate({ to: "/dashboard", replace: true });
        } else {
          setSent(true);
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        navigate({ to: "/dashboard", replace: true });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center px-6 py-10">
      <div className="relative overflow-hidden rounded-2xl border border-border/60">
        <img
          src={heroImage}
          alt="Darts player celebrating a 170 big fish checkout in front of a dartboard"
          width={1024}
          height={768}
          className="h-44 w-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/40 to-transparent" />
        <span className="absolute bottom-3 left-4 rounded-full border border-primary/40 bg-background/70 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-primary">
          170 · The Big Fish
        </span>
      </div>

      <h1 className="mt-6 font-display text-4xl font-bold uppercase leading-none">
        {mode === "signin" ? "Welcome back" : "Join the league"}
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {mode === "signin" ? "Sign in to make your picks." : "Invite-only — enter the join code Marc gave you."}
      </p>

      {sent ? (
        <div className="panel mt-6 p-5 text-sm">
          <p className="font-semibold text-primary">Check your email</p>
          <p className="mt-1 text-muted-foreground">
            We sent a confirmation link to {email}. Click it, then come back and sign in.
          </p>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="panel mt-6 space-y-4 p-5">
          {mode === "signup" && (
            <div className="space-y-1.5">
              <Label htmlFor="name">Display name</Label>
              <Input
                id="name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Nickname on the leaderboard"
              />
            </div>
          )}
          {mode === "signup" && (
            <div className="space-y-1.5">
              <Label htmlFor="join-code">Join code</Label>
              <Input
                id="join-code"
                required
                autoComplete="off"
                autoCapitalize="characters"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="Ask Marc for the join code"
              />
              <p className="text-xs text-muted-foreground">
                Invite-only league — you need the join code from Marc to create an account.
              </p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              required
              minLength={6}
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {mode === "signin" && (
            <div className="text-right">
              <Link to="/forgot-password" className="text-xs text-muted-foreground underline underline-offset-4">
                Forgot password?
              </Link>
            </div>
          )}
          <Button type="submit" disabled={loading} className="h-12 w-full font-bold uppercase">
            {loading ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}
          </Button>
        </form>
      )}

      <button
        type="button"
        className="mt-5 text-center text-sm text-muted-foreground underline underline-offset-4"
        onClick={() => {
          setSent(false);
          setMode(mode === "signin" ? "signup" : "signin");
        }}
      >
        {mode === "signin" ? "No account yet? Sign up" : "Already have an account? Sign in"}
      </button>

      <section className="panel mt-6 p-5">
        <h2 className="font-display text-lg font-bold uppercase">What&rsquo;s it about</h2>
        <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
          <li>
            A prediction league for PDC darts. Pick the winner, the sets or legs score and the total 180s for every
            match.
          </li>
          <li>
            <span className="font-semibold text-foreground">3 points</span> for an exact score,{" "}
            <span className="font-semibold text-foreground">1 point</span> for the right winner,{" "}
            <span className="font-semibold text-foreground">5 points</span> for nailing the total 180s — up to 8 points
            a match.
          </li>
          <li>Predictions lock when each match starts, and you can change a pick any time before that.</li>
          <li>
            We&rsquo;re playing the World Darts Championship, 11 December 2026 – 3 January 2027, then every PDC
            competition across the season. The league table resets each tournament.
          </li>
          <li>
            <span className="font-semibold text-foreground">£10 a man, winner takes all.</span>
          </li>
          <li>Invite-only — ask Marc for the join code, then sign up with a display name, email and password.</li>
        </ul>
      </section>
    </div>
  );
}
