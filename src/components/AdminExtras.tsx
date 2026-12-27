import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Download, ImageDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  getLeagueBackup,
  getStillToPredict,
  type StillToPredictDay,
} from "@/lib/admin-tools.functions";
import { makeStillToPredictImage, shareOrDownload } from "@/lib/share-images";

/**
 * Admin extras (Marc, 25 Dec 2026):
 *  11. Who's still to predict — counts only, so Marc knows who to nudge.
 *  15. One-tap backup — downloads the whole league data as a JSON file.
 * Admin page only; the server functions re-check admin rights.
 */

export function WhosStillToPredict() {
  const load = useServerFn(getStillToPredict);
  const [days, setDays] = useState<StillToPredictDay[] | null>(null);
  const [overall, setOverall] = useState<{ name: string; done: number; total: number }[]>([]);
  const [error, setError] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [posterBusy, setPosterBusy] = useState(false);

  useEffect(() => {
    let live = true;
    const run = () =>
      load()
        .then((r) => {
          if (!live) return;
          setDays(r.days);
          setOverall(r.overall);
          setError(false);
        })
        .catch(() => live && setError(true));
    run();
    const t = setInterval(run, 60000);
    return () => {
      live = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const posterDay = days?.find((d) => d.day === selectedDay) ?? days?.[0];

  async function onSharePoster() {
    if (!posterDay) return;
    setPosterBusy(true);
    try {
      // Fresh counts at tap time, so the poster never shames stale numbers.
      const fresh = await load().catch(() => null);
      const day = fresh?.days.find((d) => d.day === posterDay.day) ?? posterDay;
      if (fresh) {
        setDays(fresh.days);
        setOverall(fresh.overall);
      }
      const time = (iso: string) =>
        new Date(iso).toLocaleTimeString("en-GB", {
          timeZone: "Europe/London",
          hour: "2-digit",
          minute: "2-digit",
        });
      const blob = await makeStillToPredictImage({
        dateLabel: day.label,
        roundLabel: day.round || undefined,
        tournament: day.tournament || "Darts Predictor",
        firstLock: time(day.firstLock),
        fixtures: day.fixtures.map((f) => ({ time: time(f.startsAt), a: f.a, b: f.b })),
        counts: day.counts,
      });
      const how = await shareOrDownload(
        blob,
        `whos-still-to-predict-${day.day}.png`,
        "Who's Still To Predict",
      );
      if (how === "downloaded") toast.success("Poster downloaded — drop it in the group chat");
    } catch {
      toast.error("Could not make the poster");
    } finally {
      setPosterBusy(false);
    }
  }

  return (
    <section className="panel mt-6 space-y-3 p-4">
      <div>
        <h2 className="font-display text-xl font-bold uppercase">Who's still to predict</h2>
        <p className="text-xs text-muted-foreground">
          Counts only — never anyone's picks. Locked placeholder rounds don't count.
        </p>
      </div>

      {error && <p className="text-sm text-destructive">Couldn't load pick counts right now.</p>}
      {!error && days === null && <p className="text-sm text-muted-foreground">Checking…</p>}
      {days !== null && days.length === 0 && (
        <p className="text-sm text-muted-foreground">No upcoming unlocked fixtures.</p>
      )}

      {days !== null && days.length > 0 && posterDay && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Poster day">
            {days.map((d) => (
              <button
                key={d.day}
                type="button"
                onClick={() => setSelectedDay(d.day)}
                className={`rounded-full px-3 py-1.5 text-xs font-bold ${
                  d.day === posterDay.day
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-muted-foreground"
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
          <Button type="button" className="h-11 w-full gap-2" disabled={posterBusy} onClick={onSharePoster}>
            <ImageDown className="size-4" />
            {posterBusy ? "Making poster…" : `Share poster · ${posterDay.label}`}
          </Button>
        </div>
      )}

      {days?.map((d, di) => (
        <div key={d.day} className="rounded-lg bg-secondary/50 p-3">
          <p className="text-sm font-bold">
            {di === 0 ? "Next session · " : ""}
            {d.label}
            {d.round ? ` · ${d.round}` : ""} · {d.total} match{d.total === 1 ? "" : "es"}
          </p>
          <p className="text-xs text-muted-foreground">
            First lock{" "}
            {new Date(d.firstLock).toLocaleTimeString("en-GB", {
              timeZone: "Europe/London",
              hour: "2-digit",
              minute: "2-digit",
            })}
            {d.tournament ? ` · ${d.tournament}` : ""}
          </p>
          <ul className="mt-2 space-y-1.5">
            {d.counts.map((c) => {
              const all = c.done >= c.total;
              return (
                <li key={c.name} className="flex items-center justify-between gap-3 text-sm">
                  <span className="truncate font-semibold">{c.name}</span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 font-display text-sm font-bold tabular-nums ${
                      all ? "bg-primary/20 text-primary" : c.done === 0 ? "bg-destructive/20 text-destructive" : "bg-amber-400/20 text-amber-300"
                    }`}
                  >
                    {c.done}/{c.total}
                    {all ? " ✓" : ` · ${c.total - c.done} to go`}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {overall.length > 0 && days !== null && days.length > 1 && (
        <p className="text-xs text-muted-foreground">
          All upcoming:{" "}
          {overall.map((o) => `${o.name} ${o.done}/${o.total}`).join(" · ")}
        </p>
      )}
    </section>
  );
}

export function LeagueBackupButton() {
  const load = useServerFn(getLeagueBackup);
  const [busy, setBusy] = useState(false);

  async function onBackup() {
    setBusy(true);
    try {
      const { backup } = await load();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const day = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/London",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `darts-predictor-backup-${day}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast.success(
        `Backup downloaded — ${backup.counts.matches} fixtures, ${backup.counts.predictions} predictions`,
      );
    } catch {
      toast.error("Backup failed — try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mt-6 space-y-2 p-4">
      <h2 className="font-display text-xl font-bold uppercase">League backup</h2>
      <p className="text-xs text-muted-foreground">
        One tap downloads the whole league — fixtures, predictions, players, ticker and join
        code — as a file to keep safe. No passwords or tokens in it, ever.
      </p>
      <Button type="button" className="h-11 w-full gap-2" disabled={busy} onClick={onBackup}>
        <Download className="size-4" />
        {busy ? "Preparing backup…" : "Download league backup"}
      </Button>
    </section>
  );
}
