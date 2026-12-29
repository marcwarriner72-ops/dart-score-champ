import { usePdcPlayers } from "@/lib/pdc-players";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ChevronDown, Pencil, RotateCcw, Trash2, Unlock, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useServerFn } from "@tanstack/react-start";
import { upsertManualFixtures } from "@/lib/manual-fixtures.functions";
import { suggestMatchResult } from "@/lib/result-suggestions.functions";
import { buildBracketRounds } from "@/lib/bracket-rounds.functions";
import { getJoinCode, setJoinCode } from "@/lib/join-code.functions";
import { getLiveScoresToggle, setLiveScoresToggle } from "@/lib/live-scores.functions";
import {
  checkTimeAutoCorrectNow,
  getTimeAutoCorrectAdmin,
  noteManualStartTime,
  setTimeAutoCorrectToggle,
  undoTimeAutoCorrect,
} from "@/lib/time-autocorrect.functions";
import {
  deleteAutoTickerFn,
  editAutoTickerFn,
  getSelfRunningAdmin,
  runSelfRunningNow,
  setSelfRunningToggleFn,
  undoAutoResultFn,
} from "@/lib/self-running.functions";
import {
  announceMaxEights,
  getReactionsToggle,
  setReactionsToggle,
} from "@/lib/reactions.functions";
import { normalizeTournament, playersMatch } from "@/lib/fixture-sync";
import { AdminSyncTabs } from "@/components/AdminSyncTabs";
import { tournamentFormat } from "@/lib/fixture-format";
import { ManagePlayers, ProxyPredictions } from "@/components/AdminPlayers";
import { LeagueBackupButton, WhosStillToPredict } from "@/components/AdminExtras";
import { CompetitionReset } from "@/components/CompetitionReset";
import { AppShell } from "@/components/AppShell";
import { CountryFlag } from "@/components/CountryFlag";
import {
  COUNTRIES,
  PRESET_TOURNAMENTS,
  formatDate,
  guessCountry,
  hasStarted,
  matchFormatLabel,
  useAdminIds,
  useIsAdmin,
  useMatches,
  useProfiles,
  useSession,
  useTournaments,
  type Match,
  type Prediction,
} from "@/lib/league";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DartLoader } from "@/components/DartLoader";
import { throwDart } from "@/components/DartThrow";
import { PushAdmin } from "@/components/Push";
import { NewsAdmin } from "@/components/News";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/** Reusable "are you sure" wrapper for admin saves. */
function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-[20rem] rounded-xl">
        <AlertDialogHeader>
          <AlertDialogTitle className="font-display uppercase">{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Back</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>Confirm</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Legs vs sets picker for a fixture. */
function FormatPicker({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Scored in</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="h-11 w-full">
          <SelectValue placeholder="Legs or sets" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="legs">Legs</SelectItem>
          <SelectItem value="sets">Sets</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

/** Host country for the competition — drives the flag shown around the app. */
function CountryPicker({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Host country</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="h-11 w-full">
          <SelectValue placeholder="Select a country" />
        </SelectTrigger>
        <SelectContent>
          {COUNTRIES.map((c) => (
            <SelectItem key={c.code} value={c.code}>
              <span className="mr-2">
                <CountryFlag code={c.code} />
              </span>
              {c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}



export const Route = createFileRoute("/_authenticated/admin")({
  component: AdminPage,
  head: () => ({
    meta: [
      { title: "Admin Fixtures | Darts Predictor League" },
      {
        name: "description",
        content:
          "Add darts fixtures, edit match details, enter final leg scores and manage league admins.",
      },
      { property: "og:title", content: "Admin Fixtures | Darts Predictor League" },
      {
        property: "og:description",
        content: "Manage darts fixtures, results and league admins.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

/** ISO string -> value usable by <input type="datetime-local"> in local time. */
function toLocalInput(iso: string | null | undefined) {
  if (!iso) return "";
  let d = new Date(iso);
  if (Number.isNaN(d.getTime())) d = new Date(String(iso).replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function AdminPage() {
  const navigate = useNavigate();
  const { data: user } = useSession();
  const { data: isAdmin, isLoading: roleLoading } = useIsAdmin(user?.id);
  const { data: matches = [] } = useMatches();
  const [statusFilter, setStatusFilter] = useState<"all" | "needs" | "upcoming">("needs");
  const [tourFilter, setTourFilter] = useState("all");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!roleLoading && isAdmin === false) navigate({ to: "/dashboard", replace: true });
  }, [roleLoading, isAdmin, navigate]);

  if (!isAdmin) {
    return (
      <AppShell title="Admin">
        <DartLoader label="Checking access…" />
      </AppShell>
    );
  }

  const q = search.trim().toLowerCase();
  const tournamentNames = Array.from(
    new Set(matches.map((m) => m.tournament?.trim() || "Other fixtures")),
  ).sort();
  const visible = matches.filter((m) => {
    if (tourFilter !== "all" && (m.tournament?.trim() || "Other fixtures") !== tourFilter) return false;
    if (!q) return true;
    return [m.player_a, m.player_b, m.tournament, m.round, m.match_label, m.session]
      .filter(Boolean)
      .some((s) => String(s).toLowerCase().includes(q));
  });
  const now = Date.now();
  const active = visible
    .filter((m) => m.status !== "finished")
    .filter((m) =>
      statusFilter === "needs"
        ? new Date(m.starts_at).getTime() <= now
        : statusFilter === "upcoming"
          ? new Date(m.starts_at).getTime() > now
          : true,
    )
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  // Finished fixtures are ALWAYS in the Archive below, whatever the
  // filter tab says — hiding them behind "All" is what trapped Marc
  // when a wrong result (Noppert v Hood, 22 Dec 2026) needed fixing.
  const finished = visible
    .filter((m) => m.status === "finished")
    .sort((a, b) => new Date(b.starts_at).getTime() - new Date(a.starts_at).getTime());
  const archiveGroups: { name: string; matches: Match[] }[] = [];
  for (const m of finished) {
    const name = m.tournament?.trim() || "Other fixtures";
    const group = archiveGroups.find((g) => g.name === name);
    if (group) group.matches.push(m);
    else archiveGroups.push({ name, matches: [m] });
  }

  return (
    <AppShell title="Admin" subtitle="Fixtures and results">
      <WhosStillToPredict />
      <ProxyPredictions />
      <NewMatchForm />
      <AdminSyncTabs />

      <section className="panel mt-6 space-y-2 p-3">
        <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Filter fixtures</p>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-secondary/50 p-1" role="tablist">
          {([["needs", "Needs Score"], ["upcoming", "Upcoming"], ["all", "All"]] as const).map(([v, l]) => (
            <button key={v} role="tab" aria-selected={statusFilter === v} onClick={() => setStatusFilter(v)}
              className={`rounded-md py-2 text-xs font-bold uppercase transition ${statusFilter === v ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>
              {l}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-2">
          <Select value={tourFilter} onValueChange={setTourFilter}>
            <SelectTrigger className="h-10 w-full" aria-label="Filter by tournament"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All tournaments</SelectItem>
              {tournamentNames.map((n) => (
                <SelectItem key={n} value={n}>{n}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex gap-2">
          <Input placeholder="Search player or tournament…" value={search} onChange={(e) => setSearch(e.target.value)} className="h-10" />
          <Button variant="secondary" className="h-10" onClick={() => { setStatusFilter("needs"); setTourFilter("all"); setSearch(""); }}>Clear</Button>
        </div>
        <p className="text-xs text-muted-foreground">Showing {visible.length} of {matches.length} fixtures</p>
      </section>

      <h2 className="mt-6 font-display text-xl font-bold uppercase">{statusFilter === "needs" ? "Needs score" : statusFilter === "upcoming" ? "Upcoming" : "Active fixtures"}</h2>
      <p className="text-xs text-muted-foreground">
        Saving a result moves the fixture to the Results & Archive page.
      </p>
      <div className="mt-2 space-y-3">
        {active.length === 0 && (
          <p className="text-sm text-muted-foreground">No active fixtures.</p>
        )}
        {active.map((m) => (
          <ResultForm key={m.id} match={m} allMatches={matches} />
        ))}
      </div>

      <Collapsible className="mt-6">
        <CollapsibleTrigger className="group flex w-full items-center justify-between gap-3 rounded-xl bg-secondary/50 px-4 py-3 text-left transition active:scale-[0.99]">
          <span className="font-display text-xl font-bold uppercase">Archive</span>
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="rounded-full bg-background/70 px-2 py-0.5 text-xs font-semibold">
              {finished.length}
            </span>
            <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-3 space-y-5">
          {finished.length === 0 && (
            <p className="text-sm text-muted-foreground">No completed fixtures yet.</p>
          )}
          {archiveGroups.map((g) => (
            <div key={g.name} className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {g.name} · {g.matches.length}
              </h3>
              {g.matches.map((m) => (
                <ResultForm key={m.id} match={m} allMatches={matches} />
              ))}
            </div>
          ))}
        </CollapsibleContent>
      </Collapsible>

      <CompetitionReset />

      <LeagueBackupButton />
      <JoinCodeAdmin />
      <LiveScoresAdmin />
      <ReactionsAdmin />
      <TimeAutoCorrectAdmin />
      <SelfRunningAdmin />
      <ManagePlayers />
      <AdminManager currentUserId={user?.id} />

      <PushAdmin />
      <NewsAdmin />
    </AppShell>
  );
}


/** Invite-only joining: show/change the join code new signups need. */
function JoinCodeAdmin() {
  const getCode = useServerFn(getJoinCode);
  const saveCode = useServerFn(setJoinCode);
  const [current, setCurrent] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getCode()
      .then((r) => setCurrent(r.code))
      .catch(() => setCurrent(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onSave() {
    const code = draft.trim().toUpperCase().replace(/\s+/g, "");
    if (code.length < 3) {
      toast.error("Join code must be at least 3 characters");
      return;
    }
    setBusy(true);
    try {
      const r = await saveCode({ data: { code } });
      setCurrent(r.code);
      setDraft("");
      toast.success(`Join code changed to ${r.code}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the join code");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mt-6 space-y-2 p-4">
      <h2 className="font-display text-xl font-bold uppercase">Join code</h2>
      <p className="text-xs text-muted-foreground">
        Invite-only: new players need this code to create an account. Existing
        players just sign in as normal — changing the code does not affect them.
      </p>
      <p className="text-sm">
        Current code:{" "}
        <span className="font-mono text-base font-bold tracking-widest text-primary">
          {current ?? "…"}
        </span>
      </p>
      <div className="flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="New join code"
          autoComplete="off"
          autoCapitalize="characters"
          className="h-10"
          aria-label="New join code"
        />
        <Button className="h-10" disabled={busy || !draft.trim()} onClick={onSave}>
          {busy ? "Saving…" : "Change code"}
        </Button>
      </div>
    </section>
  );
}

/** Live scores trial kill switch: off stops all feed fetching instantly. */
function LiveScoresAdmin() {
  const getToggle = useServerFn(getLiveScoresToggle);
  const saveToggle = useServerFn(setLiveScoresToggle);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getToggle()
      .then((r) => setEnabled(r.enabled))
      .catch(() => setEnabled(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onToggle(next: boolean) {
    setBusy(true);
    try {
      const r = await saveToggle({ data: { enabled: next } });
      setEnabled(r.enabled);
      toast.success(r.enabled ? "Live scores switched on" : "Live scores switched off");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the switch");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mt-6 space-y-2 p-4">
      <h2 className="font-display text-xl font-bold uppercase">🔴 Live scores (trial)</h2>
      <p className="text-xs text-muted-foreground">
        In-play sets score from the free feed, checked once a minute only while a
        match is on. Read-only — results still need entering by hand. If it
        misbehaves, switch it off here and it stops instantly.
      </p>
      <p className="text-sm">
        Currently:{" "}
        <span className="font-bold text-primary">
          {enabled === null ? "…" : enabled ? "ON" : "OFF"}
        </span>
      </p>
      <Button
        className="h-10"
        variant={enabled ? "secondary" : "default"}
        disabled={busy || enabled === null}
        onClick={() => onToggle(!enabled)}
      >
        {busy ? "Saving…" : enabled ? "Switch live scores off" : "Switch live scores on"}
      </Button>
    </section>
  );
}

type TimeChangeRow = {
  logId: string;
  matchId: string;
  label: string;
  oldStartsAt: string;
  newStartsAt: string;
  at: string;
  undone: boolean;
};

const ukTime = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));

/**
 * Start-time auto-correct (Marc, 27 Dec 2026): feed-listed start
 * times correct estimated locks. Log + undo + off switch here.
 */
function TimeAutoCorrectAdmin() {
  const getState = useServerFn(getTimeAutoCorrectAdmin);
  const checkNow = useServerFn(checkTimeAutoCorrectNow);
  const saveToggle = useServerFn(setTimeAutoCorrectToggle);
  const undo = useServerFn(undoTimeAutoCorrect);
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [changes, setChanges] = useState<TimeChangeRow[]>([]);
  const [lastCheck, setLastCheck] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = (r: { enabled: boolean; changes: TimeChangeRow[]; lastCheck: string | null }) => {
    setEnabled(r.enabled);
    setChanges(r.changes);
    setLastCheck(r.lastCheck);
  };

  useEffect(() => {
    getState()
      .then(apply)
      .catch(() => setEnabled(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onToggle(next: boolean) {
    setBusy(true);
    try {
      const r = await saveToggle({ data: { enabled: next } });
      setEnabled(r.enabled);
      toast.success(r.enabled ? "Auto-correct switched on" : "Auto-correct switched off");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the switch");
    } finally {
      setBusy(false);
    }
  }

  async function onCheckNow() {
    setBusy(true);
    try {
      const r = await checkNow();
      apply(r);
      queryClient.invalidateQueries({ queryKey: ["matches"] });
      toast.success(
        r.changed > 0 ? `${r.changed} start time(s) corrected` : "Times already match the feed",
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Check failed");
    } finally {
      setBusy(false);
    }
  }

  async function onUndo(logId: string) {
    setBusy(true);
    try {
      const r = await undo({ data: { logId } });
      apply(r);
      queryClient.invalidateQueries({ queryKey: ["matches"] });
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not undo");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mt-6 space-y-2 p-4">
      <h2 className="font-display text-xl font-bold uppercase">🕐 Start-time auto-correct</h2>
      <p className="text-xs text-muted-foreground">
        Lock times track the feed's listed start times, checked every few minutes on
        match days. Never unlocks a locked match, never moves a lock to within 15
        minutes, and times you hand-edit here are protected. Every change is logged
        below with undo.
      </p>
      <p className="text-sm">
        Currently:{" "}
        <span className="font-bold text-primary">
          {enabled === null ? "…" : enabled ? "ON" : "OFF"}
        </span>
        {lastCheck && (
          <span className="text-muted-foreground"> · last check {ukTime(lastCheck)}</span>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          className="h-10"
          variant={enabled ? "secondary" : "default"}
          disabled={busy || enabled === null}
          onClick={() => onToggle(!enabled)}
        >
          {busy ? "Working…" : enabled ? "Switch auto-correct off" : "Switch auto-correct on"}
        </Button>
        <Button className="h-10" variant="secondary" disabled={busy} onClick={onCheckNow}>
          Check times now
        </Button>
      </div>
      {changes.length > 0 && (
        <ul className="space-y-1 pt-1 text-sm">
          {changes.slice(0, 12).map((c) => (
            <li key={c.logId} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={c.undone ? "text-muted-foreground line-through" : ""}>
                {c.label}: {ukTime(c.oldStartsAt)} → {ukTime(c.newStartsAt)}
                <span className="text-muted-foreground"> · corrected {ukTime(c.at)}</span>
              </span>
              {!c.undone && (
                <Button
                  className="h-7 px-2 text-xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => onUndo(c.logId)}
                >
                  Undo
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}


type SelfRunningState = {
  toggles: { autoResults: boolean; autoTicker: boolean; selfHealing: boolean };
  lastCheck: string | null;
  autoResults: { logId: string; label: string; score: string; total180s: number; at: string; undone: boolean }[];
  exceptions: { text: string; at: string }[];
  autoTickers: { day: string; newsId: string; message: string; at: string; deleted: boolean }[];
  healing: { at: string; fixed: string[]; exceptions: string[]; summary: string } | null;
};

/**
 * Self-running pack (Marc, 29 Dec 2026): auto-results with undo,
 * auto-ticker with delete/edit, nightly self-healing report.
 */
function SelfRunningAdmin() {
  const getState = useServerFn(getSelfRunningAdmin);
  const runNow = useServerFn(runSelfRunningNow);
  const saveToggle = useServerFn(setSelfRunningToggleFn);
  const undoResult = useServerFn(undoAutoResultFn);
  const deleteTicker = useServerFn(deleteAutoTickerFn);
  const editTicker = useServerFn(editAutoTickerFn);
  const queryClient = useQueryClient();
  const [state, setState] = useState<SelfRunningState | null>(null);
  const [busy, setBusy] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});

  useEffect(() => {
    getState()
      .then((r) => setState(r as SelfRunningState))
      .catch(() => setState(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["matches"] });
    queryClient.invalidateQueries({ queryKey: ["darts-news"] });
    queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
  };

  async function act(fn: () => Promise<unknown>, okMsg?: string) {
    setBusy(true);
    try {
      const r = (await fn()) as SelfRunningState & { ok?: boolean; message?: string };
      setState(r);
      refresh();
      if (r.message) {
        if (r.ok === false) toast.error(r.message);
        else toast.success(r.message);
      } else if (okMsg) toast.success(okMsg);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Self-running check failed");
    } finally {
      setBusy(false);
    }
  }

  const toggleRow = (
    key: "autoResults" | "autoTicker" | "selfHealing",
    label: string,
    blurb: string,
  ) => {
    const on = state?.toggles[key];
    return (
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">
            {label}: <span className="text-primary">{on === undefined ? "…" : on ? "ON" : "OFF"}</span>
          </p>
          <p className="text-xs text-muted-foreground">{blurb}</p>
        </div>
        <Button
          className="h-9"
          variant={on ? "secondary" : "default"}
          disabled={busy || on === undefined}
          onClick={() => act(() => saveToggle({ data: { key, enabled: !on } }), `${label} ${!on ? "on" : "off"}`)}
        >
          {on ? "Switch off" : "Switch on"}
        </Button>
      </div>
    );
  };

  return (
    <section className="panel mt-6 space-y-3 p-4">
      <h2 className="font-display text-xl font-bold uppercase">🤖 Self-running</h2>
      <p className="text-xs text-muted-foreground">
        Auto-results, auto-ticker and nightly self-healing. Checks run on the
        15-minute cron and when the app opens.
        {state?.lastCheck && <> Last check {ukTime(state.lastCheck)}.</>}
      </p>
      {toggleRow("autoResults", "1 · Auto-results", "Finished score + 180s auto-saved only when two feed checks agree. Never overwrites a result you entered; undo below.")}
      {toggleRow("autoTicker", "2 · Auto-ticker", "Publishes the day ticker once every match that day is finished. Delete or edit it below.")}
      {toggleRow("selfHealing", "5 · Nightly self-healing", "06:00 audit: duplicates, missing results, placeholders, times, counts, feed health. Safe fixes only, report below.")}
      <div className="flex flex-wrap gap-2">
        <Button className="h-10" variant="secondary" disabled={busy} onClick={() => act(() => runNow({ data: { healing: false } }), "Self-running check done")}>
          Check now
        </Button>
        <Button className="h-10" variant="secondary" disabled={busy} onClick={() => act(() => runNow({ data: { healing: true } }), "Healing check done")}>
          Run healing now
        </Button>
      </div>

      {state && state.autoResults.length > 0 && (
        <div>
          <p className="text-sm font-bold">Auto-saved results</p>
          <ul className="space-y-1 pt-1 text-sm">
            {state.autoResults.map((r) => (
              <li key={r.logId} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className={r.undone ? "text-muted-foreground line-through" : ""}>
                  {r.label}: {r.score}, {r.total180s}×180s
                  <span className="text-muted-foreground"> · {ukTime(r.at)}</span>
                </span>
                {!r.undone && (
                  <Button className="h-7 px-2 text-xs" variant="ghost" disabled={busy} onClick={() => act(() => undoResult({ data: { logId: r.logId } }))}>
                    Undo
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {state && state.exceptions.length > 0 && (
        <div>
          <p className="text-sm font-bold">⚠️ Exceptions (left for you)</p>
          <ul className="list-disc space-y-1 pl-5 pt-1 text-sm">
            {state.exceptions.map((e, i) => (
              <li key={i}>{e.text}</li>
            ))}
          </ul>
        </div>
      )}

      {state && state.autoTickers.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-bold">Auto-published tickers</p>
          {state.autoTickers.map((t) => (
            <div key={t.newsId} className="space-y-1 rounded-lg bg-secondary/50 p-2">
              <p className={`text-xs ${t.deleted ? "text-muted-foreground line-through" : ""}`}>
                {t.day}: {t.message}
              </p>
              {!t.deleted && (
                <div className="flex gap-2">
                  <Input
                    className="h-9 flex-1"
                    maxLength={500}
                    placeholder="Edit ticker text…"
                    value={edits[t.newsId] ?? ""}
                    onChange={(e) => setEdits({ ...edits, [t.newsId]: e.target.value })}
                    aria-label="Edit auto-ticker"
                  />
                  <Button className="h-9" variant="secondary" disabled={busy || !(edits[t.newsId] ?? "").trim()} onClick={() => act(() => editTicker({ data: { newsId: t.newsId, message: (edits[t.newsId] ?? "").trim() } }))}>
                    Save edit
                  </Button>
                  <Button className="h-9" variant="ghost" disabled={busy} onClick={() => act(() => deleteTicker({ data: { newsId: t.newsId } }))}>
                    Delete
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {state?.healing && (
        <div>
          <p className="text-sm font-bold">🩺 Latest healing report</p>
          <p className="pt-1 text-sm">{state.healing.summary}</p>
        </div>
      )}
    </section>
  );
}

/** Reactions switch: off hides buttons/counts and stops new reactions. */
function ReactionsAdmin() {
  const getToggle = useServerFn(getReactionsToggle);
  const saveToggle = useServerFn(setReactionsToggle);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getToggle()
      .then((r) => setEnabled(r.enabled))
      .catch(() => setEnabled(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onToggle(next: boolean) {
    setBusy(true);
    try {
      const r = await saveToggle({ data: { enabled: next } });
      setEnabled(r.enabled);
      toast.success(r.enabled ? "Reactions switched on" : "Reactions switched off");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the switch");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mt-6 space-y-2 p-4">
      <h2 className="font-display text-xl font-bold uppercase">👏 Reactions</h2>
      <p className="text-xs text-muted-foreground">
        Emoji reactions on finished results, revealed picks and banter chat
        messages. Switching off hides the buttons and counts everywhere and
        stops new reactions — existing ones are kept and come back when you
        switch it on again. Chat, pinning and max-8 posts are unaffected.
      </p>
      <p className="text-sm">
        Currently:{" "}
        <span className="font-bold text-primary">
          {enabled === null ? "…" : enabled ? "ON" : "OFF"}
        </span>
      </p>
      <Button
        className="h-10"
        variant={enabled ? "secondary" : "default"}
        disabled={busy || enabled === null}
        onClick={() => onToggle(!enabled)}
      >
        {busy ? "Saving…" : enabled ? "Switch reactions off" : "Switch reactions on"}
      </Button>
    </section>
  );
}


function AdminManager({ currentUserId }: { currentUserId: string | undefined }) {
  const queryClient = useQueryClient();
  const { data: profiles = [] } = useProfiles();
  const { data: adminIds = [] } = useAdminIds();

  const toggle = useMutation({
    mutationFn: async ({ id, makeAdmin }: { id: string; makeAdmin: boolean }) => {
      if (makeAdmin) {
        const { error } = await supabase.from("user_roles").insert({ user_id: id, role: "admin" });
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("user_roles")
          .delete()
          .eq("user_id", id)
          .eq("role", "admin");
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success("Admins updated");
      queryClient.invalidateQueries({ queryKey: ["admin-ids"] });
      queryClient.invalidateQueries({ queryKey: ["is-admin"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not update admins"),
  });

  return (
    <section className="panel mt-6 space-y-2 p-4">
      <h2 className="font-display text-xl font-bold uppercase">League admins</h2>
      <p className="text-xs text-muted-foreground">
        Promote friends to admin so they can add fixtures and enter results.
      </p>
      <ul className="space-y-2 pt-1">
        {profiles.map((p) => {
          const isAdmin = adminIds.includes(p.id);
          const isMe = p.id === currentUserId;
          return (
            <li
              key={p.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg bg-secondary/50 px-3 py-2"
            >
              <span className="truncate text-sm font-semibold">
                {p.display_name}
                {isMe && <span className="ml-2 text-xs text-primary">you</span>}
                {isAdmin && (
                  <span className="ml-2 text-[10px] font-bold uppercase text-gold">Admin</span>
                )}
              </span>
              <Button
                variant={isAdmin ? "ghost" : "secondary"}
                size="sm"
                disabled={isMe || toggle.isPending}
                onClick={() => toggle.mutate({ id: p.id, makeAdmin: !isAdmin })}
              >
                {isAdmin ? "Remove" : "Make admin"}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}


function NewMatchForm() {
  const queryClient = useQueryClient();
  const upsert = useServerFn(upsertManualFixtures);
  const [playerA, setPlayerA] = useState("");
  const [playerB, setPlayerB] = useState("");
  const [tournament, setTournament] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [format, setFormat] = useState("legs");
  const [country, setCountry] = useState("GB");
  const [confirming, setConfirming] = useState(false);

  /** A new tournament pre-fills format and country; admins can still override. */
  function pickTournament(v: string) {
    setTournament(v);
    setFormat(tournamentFormat(v));
    const guess = guessCountry(v);
    if (guess) setCountry(guess);
  }

  const [session, setSession] = useState("");
  const [round, setRound] = useState("");
  const [label, setLabel] = useState("");
  const create = useMutation({
    mutationFn: async () => {
      if (!playerA.trim() || !playerB.trim()) throw new Error("Both players are required");
      if (!startsAt) throw new Error("Pick a date and time");
      // Same upsert as the provider sync (matched by UTC date + player
      // pair): adding a match the sync already added updates it instead
      // of creating a duplicate. A hand-typed time is marked manual so
      // the sync can never overwrite it afterwards.
      const result = await upsert({
        data: [{
          player_a: playerA.trim(),
          player_b: playerB.trim(),
          tournament: tournament.trim() || null,
          starts_at: new Date(startsAt).toISOString(),
          format,
          country,
          session: session.trim() || null,
          round: round.trim() || null,
          match_label: label.trim() || null,
          starts_at_manual: true,
        }],
      });
      return result;
    },
    onSuccess: (result) => {
      toast.success(
        result.added > 0
          ? "Match added"
          : result.updated > 0
            ? "That fixture was already there — updated it instead of duplicating it"
            : "That fixture already exists and was left alone",
      );
      setSession("");
      setRound("");
      setLabel("");
      setPlayerA("");
      setPlayerB("");
      setTournament("");
      setStartsAt("");
      setFormat("legs");
      setConfirming(false);
      queryClient.invalidateQueries({ queryKey: ["matches"] });
      queryClient.invalidateQueries({ queryKey: ["tournaments"] });
    },

    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not add match"),
  });

  return (
    <section className="panel space-y-3 p-4">
      <h2 className="font-display text-xl font-bold uppercase">Add a match</h2>
      <PdcPlayerOptions />
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="pa">Player 1</Label>
          <Input id="pa" list="pdc-player-list" value={playerA} onChange={(e) => setPlayerA(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pb">Player 2</Label>
          <Input id="pb" list="pdc-player-list" value={playerB} onChange={(e) => setPlayerB(e.target.value)} />
        </div>
      </div>
      <TournamentPicker id="tour" value={tournament} onChange={pickTournament} />
      <CountryPicker id="country" value={country} onChange={setCountry} />
      <FormatPicker id="format" value={format} onChange={setFormat} />
      <div className="grid grid-cols-3 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="session">Session</Label>
          <Input id="session" value={session} onChange={(e) => setSession(e.target.value)} placeholder="Evening" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="round">Round</Label>
          <Input id="round" value={round} onChange={(e) => setRound(e.target.value)} placeholder="Quarter-Final" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mlabel">Match label</Label>
          <Input id="mlabel" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="QF 1" />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="when">Starts at</Label>
        <Input
          id="when"
          type="datetime-local"
          value={startsAt}
          onChange={(e) => setStartsAt(e.target.value)}
        />
      </div>
      <Button
        className="h-11 w-full font-bold uppercase transition-transform active:scale-[0.98]"
        onClick={() => {
          if (!playerA.trim() || !playerB.trim()) {
            toast.error("Both players are required");
            return;
          }
          if (!startsAt) {
            toast.error("Pick a date and time");
            return;
          }
          setConfirming(true);
        }}
        disabled={create.isPending}
      >
        Add match
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Add this fixture?"
        description={`${playerA} vs ${playerB}${tournament ? ` · ${tournament}` : ""} · ${
          format === "sets" ? "sets" : "legs"
        } · ${startsAt ? new Date(startsAt).toLocaleString() : ""}`}
        onConfirm={() => create.mutate()}
      />
    </section>
  );
}

function ResultForm({ match, allMatches }: { match: Match; allMatches: Match[] }) {
  const queryClient = useQueryClient();
  const [a, setA] = useState(match.score_a === null ? "" : String(match.score_a));
  const [b, setB] = useState(match.score_b === null ? "" : String(match.score_b));
  const [editing, setEditing] = useState(false);
  const [playerA, setPlayerA] = useState(match.player_a);
  const [playerB, setPlayerB] = useState(match.player_b);
  const [tournament, setTournament] = useState(match.tournament ?? "");
  const [startsAt, setStartsAt] = useState(toLocalInput(match.starts_at));
  const [format, setFormat] = useState(match.format === "sets" ? "sets" : "legs");
  const [country, setCountry] = useState(match.country ?? guessCountry(match.tournament) ?? "GB");
  const [t180, setT180] = useState(match.total_180s == null ? "" : String(match.total_180s));
  const [session, setSession] = useState(match.session ?? "");
  const [round, setRound] = useState(match.round ?? "");
  const [mlabel, setMlabel] = useState(match.match_label ?? "");
  /**
   * Whether the fixture sync may change this start time. Saving details
   * here marks the time as hand-corrected (starts_at_manual) unless the
   * admin ticks this box — a corrected time is then protected from being
   * overwritten by the next provider sync.
   */
  const [allowSyncTime, setAllowSyncTime] = useState(!match.starts_at_manual);
  const [confirmResult, setConfirmResult] = useState(false);
  const [confirmDetails, setConfirmDetails] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmOverride, setConfirmOverride] = useState(false);
  const [confirmReopen, setConfirmReopen] = useState(false);
  /** Started fixtures are locked for everyone, but an admin can override to fix an obvious error. */
  const started = hasStarted(match);
  const [override, setOverride] = useState(false);
  const locked = started && !override;

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["matches"] });
    queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    queryClient.invalidateQueries({ queryKey: ["tournament-leaderboard"] });
    queryClient.invalidateQueries({ queryKey: ["tournaments"] });
  };


  const bracketFn = useServerFn(buildBracketRounds);
  const maxEightFn = useServerFn(announceMaxEights);
  const noteManualFn = useServerFn(noteManualStartTime);
  const saveResult = useMutation({
    mutationFn: async () => {
      const sa = Number(a);
      const sb = Number(b);
      if (a === "" || b === "") throw new Error("Enter both set scores");
      if (sa === sb) throw new Error("A darts match can't end level");
      const { error } = await supabase
        .from("matches")
        .update({ score_a: sa, score_b: sb, status: "finished", total_180s: t180 === "" ? null : Number(t180) })
        .eq("id", match.id);
      if (error) throw error;
      // Self-building rounds: this result may complete a feeder match,
      // so refresh locked next-round placeholders ("Winner: X") and
      // unlock anything whose two players are now known. A hiccup
      // here never undoes the saved result — the 15-minute cron and
      // the Admin button run the same check.
      // Banter chat auto-post for any max-8 (exact + exact 180s).
      // Idempotent server-side; a hiccup never undoes the result.
      try {
        await maxEightFn({ data: { matchId: match.id } });
      } catch {
        /* chat auto-post is best-effort */
      }
      try {
        return await bracketFn();
      } catch {
        return null;
      }
    },
    onSuccess: (bracket) => {
      setConfirmResult(false);
      throwDart("Result saved");
      toast.success("Result saved");
      if (bracket && bracket.unlocked > 0) {
        toast.success(
          `${bracket.unlocked} next-round match${bracket.unlocked === 1 ? "" : "es"} unlocked — picks are open.`,
        );
      } else if (bracket && bracket.created > 0) {
        toast.success("Next round built — each match unlocks when both players are known.");
      }
      invalidate();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save result"),
  });

  const saveDetails = useMutation({
    mutationFn: async () => {
      if (!playerA.trim() || !playerB.trim()) throw new Error("Both players are required");
      if (!startsAt) throw new Error("Pick a date and time");
      const { error } = await supabase
        .from("matches")
        .update({
          player_a: playerA.trim(),
          player_b: playerB.trim(),
          tournament: tournament.trim() || null,
          starts_at: new Date(startsAt).toISOString(),
          format,
          country,
          session: session.trim() || null,
          round: round.trim() || null,
          match_label: mlabel.trim() || null,
          // Hand-edited times are protected from the provider sync unless
          // the admin explicitly allows the sync to change them.
          starts_at_manual: !allowSyncTime,
        })
        .eq("id", match.id);
      if (error) throw error;
      // Protect hand-set times from start-time auto-correct too
      // (allowSyncTime ticked = let the feed move it again).
      try {
        await noteManualFn({ data: { matchId: match.id, protect: !allowSyncTime } });
      } catch {
        /* best-effort */
      }
    },
    onSuccess: () => {
      toast.success("Match updated");
      setConfirmDetails(false);
      setEditing(false);
      invalidate();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not update match"),
  });

  /** Pull a finished fixture back out of the archive so the result can be redone. */
  const reopen = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("matches")
        .update({ status: "upcoming", score_a: null, score_b: null, total_180s: null })
        .eq("id", match.id);
      if (error) throw error;
    },
    onSuccess: () => {
      setConfirmReopen(false);
      setA("");
      setB("");
      setT180("");
      toast.success("Fixture re-opened");
      invalidate();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not re-open fixture"),
  });


  const suggestFn = useServerFn(suggestMatchResult);
  const suggest = useMutation({
    mutationFn: async () =>
      suggestFn({ data: { player_a: match.player_a, player_b: match.player_b } }),
    onSuccess: (result) => {
      if (!result.found) {
        toast.error("No finished result found for this match yet — enter it by hand.");
        return;
      }
      // Pre-fill only. Nothing is saved until Marc taps Save result
      // and confirms, so a suggestion can never overwrite a result
      // he entered himself.
      setA(String(result.score_a));
      setB(String(result.score_b));
      if (result.total_180s != null) setT180(String(result.total_180s));
      toast.success(
        `Suggested ${result.score_a}–${result.score_b}${result.total_180s != null ? `, ${result.total_180s} × 180s` : " (no 180s found — add them)"} — check it, then Save result.`,
      );
    },
    onError: () => toast.error("Could not fetch a suggestion — enter the result by hand."),
  });

  const remove = useMutation({
    mutationFn: async () => {
      // Deleting a fixture used to cascade-delete every prediction on
      // it, unrecoverably (Powelly's pick, 14 Dec 2026). Now: if a
      // duplicate of this fixture survives, predictions move to it;
      // if predictions exist and there is no survivor, deletion is
      // blocked instead of destroying them.
      const { data: preds, error: predError } = await supabase
        .from("predictions")
        .select("id, user_id")
        .eq("match_id", match.id);
      if (predError) throw predError;
      if (preds && preds.length > 0) {
        const survivor = allMatches.find(
          (m) =>
            m.id !== match.id &&
            normalizeTournament(m.tournament) === normalizeTournament(match.tournament) &&
            Math.abs(new Date(m.starts_at).getTime() - new Date(match.starts_at).getTime()) <=
              3 * 86400000 &&
            ((playersMatch(m.player_a, match.player_a) && playersMatch(m.player_b, match.player_b)) ||
              (playersMatch(m.player_a, match.player_b) && playersMatch(m.player_b, match.player_a))),
        );
        if (!survivor) {
          throw new Error(
            `${preds.length} prediction${preds.length === 1 ? "" : "s"} on this fixture and no duplicate to move them to — deletion blocked so nobody loses their pick.`,
          );
        }
        const { data: survivorPreds, error: survivorError } = await supabase
          .from("predictions")
          .select("user_id")
          .eq("match_id", survivor.id);
        if (survivorError) throw survivorError;
        const alreadyPicked = new Set((survivorPreds ?? []).map((p) => p.user_id));
        const movable = preds.filter((p) => !alreadyPicked.has(p.user_id));
        if (movable.length > 0) {
          const { error: moveError } = await supabase
            .from("predictions")
            .update({ match_id: survivor.id })
            .in("id", movable.map((p) => p.id));
          if (moveError) throw moveError;
        }
        // Picks whose owner already predicted on the survivor stay
        // behind and go with the duplicate — the survivor's pick is
        // the one that counts, so nobody loses a scoring prediction.
      }
      const { error } = await supabase.from("matches").delete().eq("id", match.id);
      if (error) throw error;
    },
    onSuccess: () => {
      setConfirmDelete(false);
      toast.success("Match deleted");
      invalidate();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not delete"),
  });

  return (
    <div className="panel p-4">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div className="min-w-0">
          <p className="truncate font-display text-lg font-bold uppercase">
            {match.player_a} <span className="text-accent">vs</span> {match.player_b}
          </p>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <CountryFlag code={match.country ?? guessCountry(match.tournament)} />
            <span className="truncate">
              {formatDate(match.starts_at)}
              {match.tournament ? ` · ${match.tournament}` : ""} · {matchFormatLabel(match)}
            </span>
          </p>
        </div>
        <div className="flex shrink-0 items-center">
          {locked ? (
            <button
              type="button"
              onClick={() => setConfirmOverride(true)}
              className="flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-accent"
            >
              <Unlock className="size-3" /> Fix error
            </button>
          ) : (

            <>
              {started && (
                <span className="flex items-center gap-1 rounded-full bg-accent/15 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-accent">
                  <Unlock className="size-3" /> Override
                </span>
              )}
              {match.status === "finished" && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Re-open fixture"
                  onClick={() => setConfirmReopen(true)}
                >
                  <RotateCcw className="size-4" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                aria-label="Edit match details"
                onClick={() => setEditing((v) => !v)}
              >
                <Pencil className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="text-destructive"
                aria-label="Delete match"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="size-4" />
              </Button>
            </>
          )}
        </div>
      </div>

      {editing && !locked && (
        <div className="mt-3 space-y-3 rounded-lg bg-secondary/40 p-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor={`pa-${match.id}`}>Player A</Label>
              <Input
                id={`pa-${match.id}`}
                list="pdc-player-list"
                value={playerA}
                onChange={(e) => setPlayerA(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`pb-${match.id}`}>Player B</Label>
              <Input
                id={`pb-${match.id}`}
                list="pdc-player-list"
                value={playerB}
                onChange={(e) => setPlayerB(e.target.value)}
              />
            </div>
          </div>
          <TournamentPicker id={`tour-${match.id}`} value={tournament} onChange={setTournament} />
          <CountryPicker id={`country-${match.id}`} value={country} onChange={setCountry} />
          <FormatPicker id={`format-${match.id}`} value={format} onChange={setFormat} />
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor={`ses-${match.id}`}>Session</Label>
              <Input id={`ses-${match.id}`} value={session} onChange={(e) => setSession(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`rnd-${match.id}`}>Round</Label>
              <Input id={`rnd-${match.id}`} value={round} onChange={(e) => setRound(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`lbl-${match.id}`}>Match label</Label>
              <Input id={`lbl-${match.id}`} value={mlabel} onChange={(e) => setMlabel(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`when-${match.id}`}>Starts at</Label>
            <Input
              id={`when-${match.id}`}
              type="datetime-local"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
            />
            <label className="flex items-start gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={allowSyncTime}
                onChange={(e) => setAllowSyncTime(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Allow the fixture sync to change this start time. Unticked, this time is
                protected and the sync will leave it alone.
              </span>
            </label>
          </div>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              className="h-11 flex-1 font-bold uppercase"
              onClick={() => {
                setPlayerA(match.player_a);
                setPlayerB(match.player_b);
                setTournament(match.tournament ?? "");
                setStartsAt(toLocalInput(match.starts_at));
                setAllowSyncTime(!match.starts_at_manual);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
            <Button
              className="h-11 flex-1 font-bold uppercase"
              onClick={() => setConfirmDetails(true)}
              disabled={saveDetails.isPending}
            >
              Save details
            </Button>
          </div>
        </div>
      )}


      {locked && (
        <p className="mt-2 text-xs text-muted-foreground">
          {match.status === "finished"
            ? "This one's in the archive. Tap “Fix error” to correct the players, competition, date, score — or to re-open or remove it."
            : "This fixture has thrown off. Tap “Fix error” to correct the details, or just enter the final score below."}
        </p>
      )}



      <div className="mt-3 flex items-end gap-2">
        <div className="space-y-1">
          <Label className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Sets</Label>
          <Input
            inputMode="numeric"
            className="h-11 w-14 text-center font-display text-xl"
            value={a}
            onChange={(e) => setA(e.target.value.replace(/\D/g, "").slice(0, 2))}
            aria-label={`Sets for ${match.player_a}`}
          />
        </div>
        <span className="pb-2.5 text-muted-foreground">–</span>
        <div className="space-y-1">
          <Label className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Sets</Label>
          <Input
            inputMode="numeric"
            className="h-11 w-14 text-center font-display text-xl"
            value={b}
            onChange={(e) => setB(e.target.value.replace(/\D/g, "").slice(0, 2))}
            aria-label={`Sets for ${match.player_b}`}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
            Total 180s (both players)
          </Label>
          <Input
            inputMode="numeric"
            className="h-11 w-16 text-center font-display text-xl"
            value={t180}
            onChange={(e) => setT180(e.target.value.replace(/\D/g, "").slice(0, 2))}
            aria-label="Total 180s, both players"
            placeholder="180s"
          />
        </div>
        <Button
          className="ml-auto h-11 font-bold uppercase transition-transform active:scale-95"
          onClick={() => setConfirmResult(true)}
          disabled={saveResult.isPending}
        >
          {match.status === "finished" ? "Update" : "Save result"}
        </Button>
      </div>
      {match.status !== "finished" && started && (
        <Button
          variant="secondary"
          className="mt-2 h-10 w-full font-bold uppercase"
          disabled={suggest.isPending}
          onClick={() => suggest.mutate()}
        >
          {suggest.isPending ? "Fetching…" : "Fetch suggested result"}
        </Button>
      )}

      <AdminPredictions match={match} />



      <ConfirmDialog
        open={confirmResult}
        onOpenChange={setConfirmResult}
        title="Save this result?"
        description={`${match.player_a} ${a || "?"}–${b || "?"} ${match.player_b} in ${matchFormatLabel(
          match,
        ).toLowerCase()}${t180 !== "" ? `, ${t180} × 180s` : ""}. This finishes the match and scores everyone's predictions.`}
        onConfirm={() => saveResult.mutate()}
      />
      <ConfirmDialog
        open={confirmDetails}
        onOpenChange={setConfirmDetails}
        title="Save these changes?"
        description={`${playerA} vs ${playerB}${tournament ? ` · ${tournament}` : ""} · ${
          format === "sets" ? "sets" : "legs"
        } · ${startsAt ? new Date(startsAt).toLocaleString() : ""}`}
        onConfirm={() => saveDetails.mutate()}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this fixture?"
        description={`${match.player_a} vs ${match.player_b} will be removed. Predictions on it move to a duplicate fixture if one exists; if there is none, deletion is blocked so nobody loses their pick.`}
        onConfirm={() => remove.mutate()}
      />
      <ConfirmDialog
        open={confirmOverride}
        onOpenChange={setConfirmOverride}
        title="Fix a clear error?"
        description="You'll be able to edit, re-open or delete this fixture even though it has already been played. Only do this to correct a clear and obvious error."

        onConfirm={() => {
          setOverride(true);
          setConfirmOverride(false);
          toast.success("Fixture unlocked");
        }}
      />
      <ConfirmDialog
        open={confirmReopen}
        onOpenChange={setConfirmReopen}
        title="Re-open this fixture?"
        description="The result is cleared and the match leaves the archive until you save a new score. Everyone's points update straight away."
        onConfirm={() => reopen.mutate()}
      />
    </div>

  );
}

const NEW_TOURNAMENT = "__new__";

/** Pick an existing tournament from a dropdown, or type a brand new one. */
function TournamentPicker({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const { data: tournaments = [] } = useTournaments();
  const names = Array.from(
    new Set([
      ...PRESET_TOURNAMENTS,
      ...tournaments.map((t) => t.tournament).filter((t) => t !== "Other"),
    ]),
  );
  const known = value !== "" && names.includes(value);
  const [custom, setCustom] = useState(!known && value !== "");

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Tournament</Label>
      <Select
        value={custom ? NEW_TOURNAMENT : known ? value : ""}
        onValueChange={(v) => {
          if (v === NEW_TOURNAMENT) {
            setCustom(true);
            onChange("");
          } else {
            setCustom(false);
            onChange(v);
          }
        }}
      >
        <SelectTrigger id={id} className="h-11 w-full">
          <SelectValue placeholder="Select a tournament" />
        </SelectTrigger>
        <SelectContent>
          {names.map((n) => (
            <SelectItem key={n} value={n}>
              {n}
            </SelectItem>
          ))}
          <SelectItem value={NEW_TOURNAMENT}>+ New tournament…</SelectItem>
        </SelectContent>
      </Select>
      {custom && (
        <Input
          value={value}
          placeholder="Tournament name"
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      <p className="text-xs text-muted-foreground">
        The league table resets for each tournament and past ones move to the archive.
      </p>
    </div>
  );
}

/** Admin panel to add, change or remove any player's prediction on a fixture — even after it's played. */
function AdminPredictions({ match }: { match: Match }) {
  const queryClient = useQueryClient();
  const { data: profiles = [] } = useProfiles();
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, { winner: string; a: string; b: string; g: string }>>({});
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const { data: picks = [] } = useQuery({
    queryKey: ["match-predictions", match.id],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("predictions")
        .select("*")
        .eq("match_id", match.id);
      if (error) throw error;
      return (data ?? []) as Prediction[];
    },
  });

  const byUser = new Map(picks.map((p) => [p.user_id, p]));

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["match-predictions", match.id] });
    queryClient.invalidateQueries({ queryKey: ["all-predictions"] });
    queryClient.invalidateQueries({ queryKey: ["predictions"] });
    queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    queryClient.invalidateQueries({ queryKey: ["tournament-leaderboard"] });
  };

  const draftFor = (userId: string) => {
    const existing = byUser.get(userId);
    return (
      drafts[userId] ?? {
        winner:
          existing?.predicted_winner === match.player_a
            ? "a"
            : existing?.predicted_winner === match.player_b
              ? "b"
              : (existing?.predicted_winner ?? ""),
        a: existing ? String(existing.score_a) : "",
        b: existing ? String(existing.score_b) : "",
        g: existing?.guess_180s == null ? "" : String(existing.guess_180s),
      }
    );
  };

  const setDraft = (userId: string, patch: Partial<{ winner: string; a: string; b: string; g: string }>) =>
    setDrafts((d) => ({ ...d, [userId]: { ...draftFor(userId), ...patch } }));

  const save = useMutation({
    mutationFn: async (userId: string) => {
      const d = draftFor(userId);
      if (d.winner !== "a" && d.winner !== "b") throw new Error("Pick a winner");
      if (d.a === "" || d.b === "") throw new Error("Enter both scores");
      const sa = Number(d.a);
      const sb = Number(d.b);
      if (sa === sb) throw new Error("A darts match can't end level");
      const { error } = await supabase.from("predictions").upsert(
        {
          match_id: match.id,
          user_id: userId,
          predicted_winner: d.winner,
          score_a: sa,
          score_b: sb,
          guess_180s: d.g === "" ? null : Number(d.g),
        },
        { onConflict: "match_id,user_id" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      setConfirmFor(null);
      throwDart("Prediction saved");
      toast.success("Prediction saved");
      invalidate();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not save prediction"),
  });

  const remove = useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await supabase
        .from("predictions")
        .delete()
        .eq("match_id", match.id)
        .eq("user_id", userId);
      if (error) throw error;
    },
    onSuccess: () => {
      setConfirmRemove(null);
      setDrafts({});
      toast.success("Prediction removed");
      invalidate();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not remove prediction"),
  });

  const nameOf = (userId: string) =>
    profiles.find((p) => p.id === userId)?.display_name ?? "Player";

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mt-3">
      <CollapsibleTrigger className="flex w-full items-center gap-2 rounded-lg bg-secondary/40 px-3 py-2 text-left">
        <Users className="size-4 text-accent" />
        <span className="text-xs font-bold uppercase tracking-wide">
          Predictions{open ? ` (${picks.length})` : ""}
        </span>
        <ChevronDown
          className={`ml-auto size-4 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2 space-y-2">
        <p className="text-xs text-muted-foreground">
          Add or correct anyone's pick, even for a match that's already been played. Points update
          straight away.
        </p>
        {profiles.filter((p) => p.is_active || byUser.has(p.id)).map((p) => {
          const d = draftFor(p.id);
          const existing = byUser.get(p.id);
          return (
            <div key={p.id} className="rounded-lg bg-secondary/30 p-3">
              <div className="flex items-center gap-2">
                <p className="truncate text-sm font-semibold">{p.display_name}</p>
                {!existing && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold uppercase text-muted-foreground">
                    No pick
                  </span>
                )}
                {existing && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="ml-auto text-destructive"
                    aria-label={`Remove ${p.display_name}'s prediction`}
                    onClick={() => setConfirmRemove(p.id)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
              <div className="mt-2 space-y-2">
                <Select value={d.winner} onValueChange={(v) => setDraft(p.id, { winner: v })}>
                  <SelectTrigger className="h-10 w-full" aria-label={`Winner for ${p.display_name}`}>
                    <SelectValue placeholder="Winner" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="a">{match.player_a}</SelectItem>
                    <SelectItem value="b">{match.player_b}</SelectItem>
                  </SelectContent>
                </Select>
                <div className="flex items-center gap-2">
                  <Input
                    inputMode="numeric"
                    className="h-10 w-14 text-center font-display text-lg"
                    value={d.a}
                    aria-label={`${match.player_a} score for ${p.display_name}`}
                    onChange={(e) =>
                      setDraft(p.id, { a: e.target.value.replace(/\D/g, "").slice(0, 2) })
                    }
                  />
                  <span className="text-muted-foreground">–</span>
                  <Input
                    inputMode="numeric"
                    className="h-10 w-14 text-center font-display text-lg"
                    value={d.b}
                    aria-label={`${match.player_b} score for ${p.display_name}`}
                    onChange={(e) =>
                      setDraft(p.id, { b: e.target.value.replace(/\D/g, "").slice(0, 2) })
                    }
                  />
                  <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    {matchFormatLabel(match)}
                  </span>
                  <Input
                    inputMode="numeric"
                    className="h-10 w-14 text-center font-display text-lg"
                    value={d.g}
                    placeholder="180s"
                    aria-label={`180s guess for ${p.display_name}`}
                    onChange={(e) => setDraft(p.id, { g: e.target.value.replace(/\D/g, "").slice(0, 2) })}
                  />
                  <Button
                    className="ml-auto h-10 font-bold uppercase"
                    onClick={() => setConfirmFor(p.id)}
                    disabled={save.isPending}
                  >
                    Save
                  </Button>
                </div>
              </div>
            </div>
          );
        })}
      </CollapsibleContent>

      <ConfirmDialog
        open={confirmFor !== null}
        onOpenChange={(o) => !o && setConfirmFor(null)}
        title="Save this prediction?"
        description={
          confirmFor
            ? `${nameOf(confirmFor)}: ${draftFor(confirmFor).winner || "?"} to win, ${
                draftFor(confirmFor).a || "?"
              }–${draftFor(confirmFor).b || "?"} in ${matchFormatLabel(match).toLowerCase()}.`
            : ""
        }
        onConfirm={() => confirmFor && save.mutate(confirmFor)}
      />
      <ConfirmDialog
        open={confirmRemove !== null}
        onOpenChange={(o) => !o && setConfirmRemove(null)}
        title="Remove this prediction?"
        description={
          confirmRemove
            ? `${nameOf(confirmRemove)}'s pick on this fixture will be deleted and their points recalculated.`
            : ""
        }
        onConfirm={() => confirmRemove && remove.mutate(confirmRemove)}
      />
    </Collapsible>
  );
}

function PdcPlayerOptions() {
  const { data = [] } = usePdcPlayers();
  return (
    <datalist id="pdc-player-list">
      {data.map((p) => (
        <option key={p.player_id} value={p.name}>{p.nickname ?? ""}</option>
      ))}
    </datalist>
  );
}
