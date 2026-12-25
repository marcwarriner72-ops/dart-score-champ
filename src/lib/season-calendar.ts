/**
 * Season calendar (Marc, 25 Dec 2026): the big televised PDC events
 * of 2027 with confirmed dates/venues, checked 25 Dec 2026 against
 * the PDC's published 2027 calendar (via Sky Sports / Live Darts /
 * CSW Darts listings). Anything not confirmed is labelled TBC —
 * never invent a date. The live month-by-month tour schedule stays
 * on the PDC Calendar page (cswdarts feed); Premier League nights
 * have their own tab (src/lib/premier-league.ts).
 *
 * Fixtures/placeholders for these are NOT seeded from here: locked
 * placeholders only appear once a draw/bracket is officially known
 * (self-building rounds), so no fake fixtures are ever created.
 */

export type SeasonEvent = {
  name: string;
  /** ISO start date (Europe/London), null when TBC. */
  start: string | null;
  /** ISO end date, null when single-day or TBC. */
  end: string | null;
  /** Human date label, e.g. "14–15 Jan" or "Dec · dates TBC". */
  label: string;
  venue: string;
  kind: "World Series" | "Major" | "Premier League";
  /** In-app route for more detail, if any. */
  to?: string;
};

export const SEASON_2027: SeasonEvent[] = [
  { name: "Bahrain Darts Masters", start: "2027-01-14", end: "2027-01-15", label: "14–15 Jan", venue: "Terminal 4 by Beyon, Sakhir", kind: "World Series" },
  { name: "Dubai Darts Masters", start: "2027-01-22", end: "2027-01-23", label: "22–23 Jan", venue: "Coca-Cola Arena, Dubai", kind: "World Series" },
  { name: "World Masters", start: "2027-01-27", end: "2027-01-31", label: "27–31 Jan", venue: "Arena MK, Milton Keynes", kind: "Major" },
  { name: "Premier League Darts", start: "2027-02-04", end: "2027-05-27", label: "4 Feb – 27 May · 17 nights", venue: "Touring arenas · Finals The O2, London", kind: "Premier League", to: "/premier-league" },
  { name: "UK Open", start: "2027-03-05", end: "2027-03-07", label: "5–7 Mar", venue: "Butlin's, Minehead", kind: "Major" },
  { name: "Swedish Darts Masters", start: "2027-06-04", end: "2027-06-05", label: "4–5 Jun", venue: "Scandinavium, Gothenburg", kind: "World Series" },
  { name: "World Cup of Darts", start: "2027-06-10", end: "2027-06-13", label: "10–13 Jun", venue: "Frankfurt", kind: "Major" },
  { name: "European Open", start: "2027-06-18", end: "2027-06-20", label: "18–20 Jun", venue: "Salzburg", kind: "Major" },
  { name: "US Darts Masters", start: "2027-06-25", end: "2027-06-26", label: "25–26 Jun", venue: "Madison Square Garden, New York", kind: "World Series" },
  { name: "Danish Darts Masters", start: "2027-07-02", end: "2027-07-03", label: "2–3 Jul", venue: "Forum Copenhagen", kind: "World Series" },
  { name: "World Matchplay", start: "2027-07-17", end: "2027-07-25", label: "17–25 Jul", venue: "Winter Gardens, Blackpool", kind: "Major" },
  { name: "New Zealand Darts Masters", start: "2027-08-13", end: "2027-08-14", label: "13–14 Aug", venue: "Spark Arena, Auckland", kind: "World Series" },
  { name: "Australian Darts Masters", start: "2027-08-20", end: "2027-08-21", label: "20–21 Aug", venue: "WIN Entertainment Centre, Wollongong", kind: "World Series" },
  { name: "World Series of Darts Finals", start: "2027-09-16", end: "2027-09-19", label: "16–19 Sep", venue: "AFAS Live, Amsterdam", kind: "Major" },
  { name: "World Grand Prix", start: "2027-09-27", end: "2027-10-03", label: "27 Sep – 3 Oct", venue: "Mattioli Arena, Leicester", kind: "Major" },
  { name: "European Championship", start: "2027-10-26", end: "2027-10-31", label: "26–31 Oct", venue: "Dortmund", kind: "Major" },
  { name: "Grand Slam of Darts", start: "2027-11-06", end: "2027-11-14", label: "6–14 Nov", venue: "Wolverhampton", kind: "Major" },
  { name: "Players Championship Finals", start: "2027-11-26", end: "2027-11-28", label: "26–28 Nov", venue: "Butlin's, Minehead", kind: "Major" },
  { name: "World Darts Championship 2027/28", start: null, end: null, label: "Dec · dates TBC", venue: "Alexandra Palace, London", kind: "Major" },
];

/** Events not yet finished (TBC ones always kept at the end). */
export function upcomingSeasonEvents(now = new Date()): SeasonEvent[] {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return SEASON_2027.filter((e) => {
    const last = e.end ?? e.start;
    return last === null || last >= today;
  });
}
