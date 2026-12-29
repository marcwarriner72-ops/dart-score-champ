import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { buildBracketRounds } from "@/lib/bracket-rounds.functions";
import { CsvBulkUpload } from "@/components/CsvBulkUpload";
import { ForceSync } from "@/components/ForceSync";
import { CalendarImport } from "@/components/CalendarImport";

type SyncTab = "how" | "api" | "calendar" | "csv";

const TABS: { id: SyncTab; label: string }[] = [
  { id: "how", label: "How it works" },
  { id: "api", label: "API sync" },
  { id: "calendar", label: "Calendar import" },
  { id: "csv", label: "CSV" },
];

/**
 * The fixture sync / import area of Admin, split into four tabs so it
 * is clear what each route does and when to use it. Everything below
 * the tabs — Add a match, the fixture list, players, push, news — is
 * untouched.
 */
export function AdminSyncTabs() {
  const [tab, setTab] = useState<SyncTab>("how");
  const queryClient = useQueryClient();
  const bracketFn = useServerFn(buildBracketRounds);
  const bracket = useMutation({
    mutationFn: async () => bracketFn(),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["matches"] });
      const parts: string[] = [];
      if (result.created) parts.push(`${result.created} locked placeholder${result.created === 1 ? "" : "s"} created`);
      if (result.updated) parts.push(`${result.updated} winner name${result.updated === 1 ? "" : "s"} updated`);
      if (result.unlocked) parts.push(`${result.unlocked} unlocked — picks open`);
      toast.success(parts.length ? `Next round: ${parts.join(", ")}.` : "Next round already up to date.");
      for (const note of result.notes) toast.message(note);
    },
    onError: () => toast.error("Could not run the next-round check — try again in a minute."),
  });

  return (
    <section className="panel mt-6 space-y-3 p-3">
      <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Fixtures — sync &amp; import</p>
      <div className="grid grid-cols-4 gap-1 rounded-lg bg-secondary/50 p-1" role="tablist" aria-label="Fixture sync and import">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-md px-1 py-2 text-[11px] font-bold uppercase leading-tight transition ${
              tab === t.id ? "bg-primary text-primary-foreground" : "text-muted-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "how" && (
        <div className="space-y-4 px-1 py-1 text-sm">
          <div>
            <h3 className="font-bold">What the app does on its own</h3>
            <p className="text-muted-foreground">
              You don&apos;t normally need to do anything here. Fixtures come from the PDC calendar — it is
              checked every morning at 06:00, and you can add more with the Calendar import tab. Results
              are entered by hand in Admin after each match, and players get a nudge 60 minutes before a
              session if they haven&apos;t predicted yet.
            </p>
          </div>
          <div>
            <h3 className="font-bold">Which tab is for what</h3>
            <p className="text-muted-foreground">
              <span className="font-semibold text-foreground">Calendar import</span> is the route for
              fixtures now — use it to add matches from the PDC calendar.{" "}
              <span className="font-semibold text-foreground">API sync</span> only holds the daily
              calendar check, because the DataSportAPI trial has ended.{" "}
              <span className="font-semibold text-foreground">CSV</span> is for a file you build yourself.
            </p>
          </div>
          <div>
            <h3 className="font-bold">The API is off</h3>
            <p className="text-muted-foreground">
              The DataSportAPI free trial ended on 7 December 2026, so automatic fixture and results sync
              is off — the API answers 402 free_trial_ended. Fixtures now come from the PDC calendar
              (Calendar import tab, or the daily 06:00 check), and results are typed in by hand on each
              fixture below. If a paid plan ever starts, the same key works again and the API sync can be
              switched back on.
            </p>
          </div>
          <div>
            <h3 className="font-bold">If the times look wrong</h3>
            <p className="text-muted-foreground">
              Times from the calendar are staggered estimates, not the real PDC session times — that&apos;s
              why you sometimes see matches listed through the night. Fix a time with the pencil on the
              fixture below and it will never be overwritten.
            </p>
          </div>
          <div>
            <h3 className="font-bold">Later rounds build themselves</h3>
            <p className="text-muted-foreground">
              The next round appears on its own as locked placeholders — &ldquo;Winner of Littler v
              Williams v Winner of Dekker v Doets&rdquo; — so everyone can see the potential pairings.
              As soon as both players are known, predicting unlocks straight away, even before the
              official order of play; the start time is an estimate that auto-corrects when the real
              listed time appears. The check runs every 15 minutes, at 06:00, whenever you save a
              result and when the app loads; this button runs it right now.
            </p>
            <button
              type="button"
              disabled={bracket.isPending}
              onClick={() => bracket.mutate()}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50"
            >
              {bracket.isPending ? "Checking…" : "Build / unlock next round"}
            </button>
          </div>
        </div>
      )}

      {tab === "api" && (
        <div className="px-1 py-1">
          <p className="text-sm text-muted-foreground">
            Automatic sync is off. The DataSportAPI free trial ended on 7 December 2026, so the app no
            longer fetches fixtures or results from the API (it answers 402 free_trial_ended). Fixtures
            come from the PDC calendar instead — use the Calendar import tab — and results are entered
            by hand on each fixture below. The daily calendar check below still runs, and it
            doesn&apos;t use the API.
          </p>
          <ForceSync />
        </div>
      )}

      {tab === "calendar" && <CalendarImport />}

      {tab === "csv" && (
        <div className="px-1 py-1">
          <p className="text-sm text-muted-foreground">
            Build the file yourself — one row per match, with both players and a date — upload it, and the
            fixtures are added. Uploading the same file again will not duplicate anything.
          </p>
          <CsvBulkUpload />
        </div>
      )}
    </section>
  );
}
