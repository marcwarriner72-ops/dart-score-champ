import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Megaphone, RefreshCw, Send, Sparkles, Trash2 } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { generateTickerDraft, publishTicker } from "@/lib/admin-tools.functions";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

function useNews() {
  return useQuery({
    queryKey: ["darts-news"],
    refetchInterval: 15000,
    queryFn: async () => {
      const { data, error } = await supabase.from("news_updates").select("id,message,created_at").order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function NewsTicker() {
  const { data, isError } = useNews();
  const latestId = data?.[0]?.id;
  const [shimmer, setShimmer] = useState(false);
  useEffect(() => {
    if (!latestId) return;
    try {
      const seen = localStorage.getItem("ticker-seen-id");
      localStorage.setItem("ticker-seen-id", latestId);
      if (seen && seen !== latestId) {
        setShimmer(true);
        const t = setTimeout(() => setShimmer(false), 2400);
        return () => clearTimeout(t);
      }
    } catch { /* storage unavailable */ }
  }, [latestId]);
  const text = data?.length ? data.map((n) => n.message).join("     •     ") : isError ? "News updates temporarily unavailable" : "No announcements at the moment";
  return (
    <aside aria-label="Breaking news" className={`grid grid-cols-[auto_minmax(0,1fr)] items-center border-y border-border bg-card ${shimmer ? "ticker-shimmer" : ""}`}>
      <div className="flex h-10 items-center gap-1.5 bg-destructive px-3 text-xs font-bold uppercase text-destructive-foreground"><Megaphone className="size-3.5" /> News</div>
      <div className="news-track min-w-0 overflow-hidden px-3 py-2 text-sm"><p className={data?.length ? "news-scroll" : "truncate"}>{text}</p></div>
    </aside>
  );
}

export function NewsAdmin() {
  const [message, setMessage] = useState("");
  const [seed, setSeed] = useState(0);
  const [generated, setGenerated] = useState(false);
  const qc = useQueryClient();
  const { data, isError } = useNews();
  const generateDraft = useServerFn(generateTickerDraft);
  const publishTickerFn = useServerFn(publishTicker);
  // Two-step: Generate only fills the editable preview below —
  // nothing goes live until Marc taps Publish ticker.
  const generate = useMutation({
    mutationFn: async (nextSeed: number) => generateDraft({ data: { seed: nextSeed } }),
    onSuccess: (r) => { setMessage(r.draft); setGenerated(true); toast.success("Ticker draft ready — edit it, then Publish"); },
    onError: (e) => toast.error(e.message),
  });
  const publish = useMutation({
    mutationFn: async () => { await publishTickerFn({ data: { message: message.trim() } }); },
    onSuccess: () => { setMessage(""); setGenerated(false); qc.invalidateQueries({ queryKey: ["darts-news"] }); toast.success("Ticker published"); },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("news_updates").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["darts-news"] }); toast.success("News update removed"); },
    onError: (e) => toast.error(e.message),
  });
  return (
    <section className="space-y-4 pt-3">
      <h3 className="font-display text-2xl">Breaking news</h3>
      <div className="space-y-2 rounded-lg bg-secondary/50 p-3">
        <p className="text-sm font-bold">Auto ticker</p>
        <p className="text-xs text-muted-foreground">One tap writes a draft from the latest results, league and next session. Edit it below — nothing goes live until you tap Publish ticker.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="h-11 gap-2" disabled={generate.isPending} onClick={() => generate.mutate(seed)}>
            <Sparkles className="size-4" /> {generate.isPending ? "Writing ticker…" : "Generate new ticker"}
          </Button>
          {generated && (
            <Button type="button" variant="secondary" className="h-11 gap-2" disabled={generate.isPending} onClick={() => { const n = seed + 1; setSeed(n); generate.mutate(n); }}>
              <RefreshCw className="size-4" /> Regenerate
            </Button>
          )}
        </div>
      </div>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (message.trim()) publish.mutate(); }}>
        <Textarea aria-label="News update" placeholder="Withdrawals, schedule changes or big darts news…" maxLength={500} required value={message} onChange={(e) => setMessage(e.target.value)} />
        <div className="flex items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{message.length}/500</span><Button disabled={!message.trim() || publish.isPending}><Send /> Publish ticker</Button></div>
      </form>
      {isError && <p role="alert" className="text-sm text-destructive">Could not load news updates.</p>}
      <ul className="divide-y divide-border">
        {data?.map((n) => <li key={n.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3"><div className="min-w-0"><p className="break-words text-sm">{n.message}</p><time className="text-xs text-muted-foreground">{new Date(n.created_at).toLocaleDateString()}</time></div><Button variant="ghost" size="icon" aria-label={`Remove update: ${n.message}`} title="Remove update" disabled={remove.isPending} onClick={() => remove.mutate(n.id)}><Trash2 /></Button></li>)}
      </ul>
    </section>
  );
}