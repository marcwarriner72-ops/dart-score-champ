/**
 * BetMGM Premier League Darts 2027 — schedule confirmed by the PDC
 * (17 Thursday nights, 4 Feb – 27 May 2027). New format for 2027:
 * a 10-player field, with 8 playing each league night (every player
 * sits out three of the first 15 nights) in a nightly knockout.
 * The line-up is confirmed after the World Championship and the
 * nightly draws follow, so fixtures start empty and get filled in
 * here as they are announced.
 */
export type PremierLeagueNight = {
  night: number;
  /** ISO date, Europe/London */
  date: string;
  city: string;
  venue: string;
  finals?: boolean;
  /** Wikipedia page title for the venue photo. */
  venueWiki: string;
  /** Quarter-final pairings once the draw is announced. */
  fixtures?: { label: string; a: string; b: string }[];
};

export const PREMIER_LEAGUE_2027: PremierLeagueNight[] = [
  { night: 1, date: "2027-02-04", city: "Glasgow", venue: "OVO Hydro", venueWiki: "OVO_Hydro" },
  { night: 2, date: "2027-02-11", city: "Berlin", venue: "Uber Arena", venueWiki: "Uber_Arena" },
  { night: 3, date: "2027-02-18", city: "Newcastle", venue: "Utilita Arena", venueWiki: "Utilita_Arena_Newcastle" },
  { night: 4, date: "2027-02-25", city: "Belfast", venue: "The O2 Belfast", venueWiki: "SSE_Arena,_Belfast" },
  { night: 5, date: "2027-03-04", city: "Cardiff", venue: "Utilita Arena", venueWiki: "Utilita_Arena_Cardiff" },
  { night: 6, date: "2027-03-11", city: "Nottingham", venue: "Motorpoint Arena", venueWiki: "Motorpoint_Arena_Nottingham" },
  { night: 7, date: "2027-03-18", city: "Dublin", venue: "3Arena", venueWiki: "3Arena_(Dublin)" },
  { night: 8, date: "2027-03-25", city: "Antwerp", venue: "AFAS Dome", venueWiki: "AFAS_Dome" },
  { night: 9, date: "2027-04-01", city: "Brighton", venue: "Brighton Centre", venueWiki: "Brighton_Centre" },
  { night: 10, date: "2027-04-08", city: "Manchester", venue: "AO Arena", venueWiki: "AO_Arena" },
  { night: 11, date: "2027-04-15", city: "Rotterdam", venue: "Rotterdam Ahoy", venueWiki: "Rotterdam_Ahoy" },
  { night: 12, date: "2027-04-22", city: "Liverpool", venue: "M&S Bank Arena", venueWiki: "M&S_Bank_Arena" },
  { night: 13, date: "2027-04-29", city: "Birmingham", venue: "Utilita Arena", venueWiki: "Utilita_Arena_Birmingham" },
  { night: 14, date: "2027-05-06", city: "Leeds", venue: "first direct arena", venueWiki: "First_Direct_Arena" },
  { night: 15, date: "2027-05-13", city: "Aberdeen", venue: "P&J Live", venueWiki: "P&J_Live" },
  { night: 16, date: "2027-05-20", city: "Sheffield", venue: "Utilita Arena", venueWiki: "Utilita_Arena_Sheffield" },
  { night: 17, date: "2027-05-27", city: "London", venue: "The O2", finals: true, venueWiki: "The_O2_Arena" },
];
