import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarDays, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { importCalendarFixtures } from "@/lib/calendar-import.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Local YYYY-MM-DD for <input type="date">. */
function toDateInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDays(d: Date, n: number) {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
}

type Status = { ok: boolean; messages: string[] } | null;

/**
 * Calendar import — the fallback when the API sync is not working.
 * Reads the PDC calendar (cswdarts.co.uk) for the dates picked below
 * and adds only the fixtures that are missing. It never changes the
 * start time of a fixture that is already there, and it makes no
 * API calls. Times are the session start spread out across the
 * session, so they are estimates, not the real PDC times. Button
 * only — nothing runs this on a schedule.
 */
export function CalendarImport() {
  const queryClient = useQueryClient();
  const run = useServerFn(importCalendarFixtures);
  const [from, setFrom] = useState(() => toDateInput(new Date()));
  const [to, setTo] = useState(() => toDateInput(addDays(new Date(), 6)));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  function pickDays(days: number) {
    const start = new Date();
    setFrom(toDateInput(start));
    setTo(toDateInput(addDays(start, days - 1)));
    setStatus(null);
  }

  async function handleImport() {
    setBusy(true);
    setStatus(null);
    try {
      const r = await run({ data: { startDate: from, endDate: to } });
      const summary = `${r.added} added · ${r.alreadyThere} already there · ${r.skipped} skipped`;
      const messages = [`${r.sessions} session${r.sessions === 1 ? "" : "s"} in the calendar, ${from} to ${to} — ${summary}`];
      if (r.sessionsWithoutOrderOfPlay > 0)
        messages.push(
          `${r.sessionsWithoutOrderOfPlay} session${r.sessionsWithoutOrderOfPlay === 1 ? "" : "s"} had no order of play published yet, so nothing could be added from them. Try again once the draw is out.`,
        );
      if (r.added === 0 && r.alreadyThere === 0)
        messages.push("Nothing was added — check the dates and that the calendar has fixtures for them.");
      setStatus({ ok: true, messages });
      toast.success(`Calendar import: ${summary}`);
      queryClient.invalidateQueries({ queryKey: ["matches"] });
      queryClient.invalidateQueries({ queryKey: ["tournaments"] });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Calendar import failed";
      setStatus({ ok: false, messages: [message] });
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mt-4 space-y-3 p-4">
      <h2 className="font-display text-xl font-bold uppercase">Calendar import</h2>
      <p className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm font-semibold">
        Fallback — only use this when the API sync is not working.
      </p>
      <p className="text-sm text-muted-foreground">
        Reads the PDC calendar for the dates you pick and adds the fixtures that are missing. It never
        changes a fixture that is already there, and it does not touch the API at all.
      </p>
      <p className="text-sm text-muted-foreground">
        Times are estimates: the calendar only gives the session start, so matches are spread out from
        there. The API sync can still correct them later, once it is working again.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={() => pickDays(7)} disabled={busy}>
          Next 7 days
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => pickDays(14)} disabled={busy}>
          Next 14 days
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="cal-from">From</Label>
          <Input id="cal-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-11" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cal-to">To</Label>
          <Input id="cal-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-11" />
        </div>
      </div>
      <Button
        type="button"
        className="h-11 w-full font-bold uppercase transition-transform active:scale-[0.98]"
        onClick={handleImport}
        disabled={busy || !from || !to}
      >
        {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <CalendarDays aria-hidden="true" />}
        {busy ? "Importing…" : "Import from calendar"}
      </Button>
      {status && (
        <div
          role="status"
          className={cn(
            "flex gap-2 rounded-lg border p-3 text-sm",
            status.ok ? "border-primary/50 bg-primary/10" : "border-destructive/50 bg-destructive/10 text-destructive",
          )}
        >
          {status.ok ? <CheckCircle2 className="size-4 shrink-0 text-primary" /> : <XCircle className="size-4 shrink-0" />}
          <ul className="space-y-1">
            {status.messages.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
