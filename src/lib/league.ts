import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";

export type Match = {
  id: string;
  player_a: string;
  player_b: string;
  tournament: string | null;
  starts_at: string;
  status: string;
  score_a: number | null;
  score_b: number | null;
  format?: string | null;
  country?: string | null;
  external_event_id?: string | null;
  total_180s?: number | null;
  live_a?: number | null;
  live_b?: number | null;
  session?: string | null;
  round?: string | null;
  match_label?: string | null;
  /** Set when an admin archives & resets the competition. */
  archived?: boolean;
  /**
   * True when a human supplied the start time (admin edit, Add a Match,
   * CSV upload). The fixture sync never overwrites such a start time.
   */
  starts_at_manual?: boolean;
};

/** Preset PDC World Series events offered in the admin tournament dropdown. */
export const PRESET_TOURNAMENTS = [
  "Bahrain Darts Masters",
  "Saudi Arabia Darts Masters",
  "Nordic Darts Masters",
  "US Darts Masters",
  "New Zealand Darts Masters",
  "Australian Darts Masters",
  "World Series of Darts Finals",
];

/** Built-in calendar of official PDC events, used for the countdown when no fixtures are scheduled. */
export const PDC_EVENTS: { name: string; startsAt: string; country: string }[] = [
  { name: "World Grand Prix", startsAt: "2026-10-05T18:00:00Z", country: "IE" },
  { name: "European Championship", startsAt: "2026-10-22T17:00:00Z", country: "DE" },
  { name: "World Series of Darts Finals", startsAt: "2026-11-06T18:00:00Z", country: "NL" },
  { name: "Grand Slam of Darts", startsAt: "2026-11-14T12:00:00Z", country: "GB" },
  { name: "Players Championship Finals", startsAt: "2026-11-26T12:00:00Z", country: "GB" },
  { name: "World Darts Championship", startsAt: "2026-12-10T18:30:00Z", country: "GB" },
  { name: "Bahrain Darts Masters", startsAt: "2027-01-14T15:00:00Z", country: "BH" },
  { name: "The Masters", startsAt: "2027-01-29T12:00:00Z", country: "GB" },
  { name: "Premier League Darts", startsAt: "2027-02-04T19:00:00Z", country: "GB" },
  { name: "UK Open", startsAt: "2027-03-05T12:00:00Z", country: "GB" },
];

/** The next official PDC event still to come, or null when the calendar has run out. */
export function nextPdcEvent(now = Date.now()) {
  return (
    PDC_EVENTS.filter((e) => new Date(e.startsAt).getTime() > now).sort((a, b) =>
      a.startsAt.localeCompare(b.startsAt),
    )[0] ?? null
  );
}

/** Host countries used for the flag shown next to a competition. */
export const COUNTRIES: { code: string; name: string }[] = [
  { code: "GB", name: "United Kingdom" },
  { code: "IE", name: "Ireland" },
  { code: "NL", name: "Netherlands" },
  { code: "DE", name: "Germany" },
  { code: "BE", name: "Belgium" },
  { code: "DK", name: "Denmark" },
  { code: "SE", name: "Sweden" },
  { code: "AT", name: "Austria" },
  { code: "GI", name: "Gibraltar" },
  { code: "HU", name: "Hungary" },
  { code: "CZ", name: "Czechia" },
  { code: "PL", name: "Poland" },
  { code: "BH", name: "Bahrain" },
  { code: "SA", name: "Saudi Arabia" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "US", name: "United States" },
  { code: "CA", name: "Canada" },
  { code: "AU", name: "Australia" },
  { code: "NZ", name: "New Zealand" },
  { code: "JP", name: "Japan" },
  { code: "PH", name: "Philippines" },
  { code: "ZA", name: "South Africa" },
];

/** Best guess of the host country from a competition name. */
export function guessCountry(tournament: string | null | undefined): string | null {
  const t = (tournament ?? "").toLowerCase();
  if (!t) return null;
  const rules: [RegExp, string][] = [
    [/bahrain/, "BH"],
    [/saudi/, "SA"],
    [/dubai|abu dhabi|emirates/, "AE"],
    [/nordic|denmark|copenhagen/, "DK"],
    [/new zealand|auckland/, "NZ"],
    [/australia|melbourne|wollongong/, "AU"],
    [/\bus\b|united states|new york|madison/, "US"],
    [/canada|toronto/, "CA"],
    [/world series of darts finals|netherlands|dutch|amsterdam|rotterdam/, "NL"],
    [/german|europe|dortmund|munich/, "DE"],
    [/belgi|antwerp/, "BE"],
    [/gibraltar/, "GI"],
    [/hungar|budapest/, "HU"],
    [/czech|prague/, "CZ"],
    [/poland|warsaw/, "PL"],
    [/ireland|dublin/, "IE"],
    [/japan|tokyo/, "JP"],
    [/philippin/, "PH"],
    [/south africa/, "ZA"],
    [/sweden|stockholm/, "SE"],
    [/austria|graz/, "AT"],
  ];
  for (const [re, code] of rules) if (re.test(t)) return code;
  return "GB";
}

/** Country code -> flag emoji (no image assets needed). */
export function countryFlagEmoji(code: string | null | undefined) {
  if (!code || code.length !== 2) return "";
  return String.fromCodePoint(
    ...code
      .toUpperCase()
      .split("")
      .map((c) => 0x1f1e6 + c.charCodeAt(0) - 65),
  );
}

/** Flag for a fixture: stored country first, otherwise inferred from the name. */
export function matchFlag(m: Pick<Match, "country" | "tournament">) {
  return countryFlagEmoji(m.country ?? guessCountry(m.tournament));
}

/** "Legs" or "Sets" — how this fixture is scored. */
export function matchFormatLabel(m: Pick<Match, "format">) {
  return m.format === "sets" ? "Sets" : "Legs";
}


export type Prediction = {
  id: string;
  match_id: string;
  user_id: string;
  predicted_winner: string;
  score_a: number;
  score_b: number;
  guess_180s?: number | null;
};

export type LeaderboardRow = {
  user_id: string | null;
  display_name: string | null;
  points: number | null;
  predictions_made: number | null;
  exact_hits: number | null;
};

export function useSession() {
  return useQuery({
    queryKey: ["session"],
    queryFn: async () => {
      const { data } = await supabase.auth.getUser();
      return data.user ?? null;
    },
  });
}

export function useProfile(userId: string | undefined) {
  return useQuery({
    queryKey: ["profile", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId!)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

export function useIsAdmin(userId: string | undefined) {
  return useQuery({
    queryKey: ["is-admin", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", userId!)
        .eq("role", "admin")
        .maybeSingle();
      if (error) throw error;
      return !!data;
    },
  });
}

/** Re-reads fixtures whenever a match row changes (live scores), plus a 30s fallback poll. */
export function useLiveMatchUpdates() {
  const qc = useQueryClient();
  useEffect(() => {
    const ch = supabase
      .channel(`matches-live-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "matches" }, () => {
        qc.invalidateQueries({ queryKey: ["matches"] });
        qc.invalidateQueries({ queryKey: ["tournament-leaderboard"] });
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [qc]);
}

export function isLive(m: Match) {
  return m.status === "live" && m.live_a != null && m.live_b != null;
}

export function useMatches() {
  return useQuery({
    refetchInterval: 30000,
    queryKey: ["matches"],
    queryFn: async () => {
      // Paginate: PostgREST caps one response at 1000 rows.
      const pageSize = 1000;
      const all: Match[] = [];
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase
          .from("matches")
          .select("*")
          .order("starts_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        const rows = (data ?? []) as Match[];
        all.push(...rows);
        if (rows.length < pageSize) break;
      }
      return all;
    },
  });
}

export function useMyPredictions(userId: string | undefined) {
  return useQuery({
    queryKey: ["my-predictions", userId],
    enabled: !!userId,
    queryFn: async () => {
      // Paginate: PostgREST caps one response at 1000 rows.
      const pageSize = 1000;
      const all: Prediction[] = [];
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase
          .from("predictions")
          .select("*")
          .eq("user_id", userId!)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        const rows = (data ?? []) as Prediction[];
        all.push(...rows);
        if (rows.length < pageSize) break;
      }
      return all;
    },
  });
}

export function useLeaderboard() {
  return useQuery({
    queryKey: ["leaderboard"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("leaderboard")
        .select("*")
        .order("points", { ascending: false });
      if (error) throw error;
      return (data ?? []) as LeaderboardRow[];
    },
  });
}

export function predictionPoints(match: Match, p: Prediction | undefined): number | null {
  if (!p) return null;
  if (match.score_a === null || match.score_b === null) return null;
  const actual = match.score_a > match.score_b ? "a" : "b";
  const bonus = bonus180s(match, p);
  if (p.predicted_winner !== actual) return bonus;
  if (p.score_a === match.score_a && p.score_b === match.score_b) return 3 + bonus;
  return 1 + bonus;
}

/** +5 when the guessed number of 180s matches the match total exactly. */
export function bonus180s(match: Pick<Match, "total_180s">, p: Pick<Prediction, "guess_180s">): number {
  if (match.total_180s == null || p.guess_180s == null) return 0;
  return match.total_180s === p.guess_180s ? 5 : 0;
}

export function formatDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function hasStarted(match: Match) {
  return new Date(match.starts_at).getTime() <= Date.now();
}

/**
 * Placeholder fixture for a round whose players and times are not yet
 * officially confirmed (e.g. "Winner of Aspinall v van Schie"). Mirrors
 * the merge_placeholder_fixture database trigger: when the real fixture
 * is imported it merges into the placeholder, replacing the names and
 * start time. Placeholders show in the fixtures list but cannot be
 * predicted on until that merge happens.
 */
export function isPlaceholderMatch(match: Pick<Match, "player_a" | "player_b">) {
  return /^winner/i.test(match.player_a) || /^winner/i.test(match.player_b);
}

export function isArchived(match: Match) {
  return match.status === "finished";
}

/** Predictions from everyone that RLS lets us see (own + matches already started). */
export function useVisiblePredictions() {
  return useQuery({
    queryKey: ["all-predictions"],
    queryFn: async () => {
      // PostgREST caps a single response at 1000 rows; with more than
      // 1000 predictions stored, an unpaged select silently dropped the
      // newest picks (Bradwell missing from the 28 Dec reveal). Page
      // through in a stable order until a short page comes back.
      const pageSize = 1000;
      const all: Prediction[] = [];
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase
          .from("predictions")
          .select("*")
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        const rows = (data ?? []) as Prediction[];
        all.push(...rows);
        if (rows.length < pageSize) break;
      }
      return all;
    },
  });
}

export function useProfiles() {
  return useQuery({
    queryKey: ["profiles"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("*");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useAdminIds() {
  return useQuery({
    queryKey: ["admin-ids"],
    queryFn: async () => {
      const { data, error } = await supabase.from("user_roles").select("user_id").eq("role", "admin");
      if (error) throw error;
      return (data ?? []).map((r) => r.user_id);
    },
  });
}

export type TournamentRow = {
  tournament: string;
  match_count: number;
  finished_count: number;
  first_match_at: string;
  last_match_at: string;
  is_active: boolean;
};

export type TournamentStanding = LeaderboardRow & { tournament: string };

/** All tournaments derived from fixtures, most recent first. */
export function useTournaments() {
  return useQuery({
    queryKey: ["tournaments"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tournaments")
        .select("*")
        .order("last_match_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as TournamentRow[];
    },
  });
}

/** Standings split per tournament — the table resets for every new tournament. */
export function useTournamentLeaderboard() {
  return useQuery({
    queryKey: ["tournament-leaderboard"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tournament_leaderboard")
        .select("*")
        .order("points", { ascending: false });
      if (error) throw error;
      return (data ?? []) as TournamentStanding[];
    },
  });
}

export function matchTournament(m: Match) {
  return m.tournament || "Other";
}
