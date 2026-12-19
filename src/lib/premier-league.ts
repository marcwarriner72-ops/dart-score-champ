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
  /** Quarter-final pairings once the draw is announced. */
  fixtures?: { label: string; a: string; b: string }[];
};

export const PREMIER_LEAGUE_2027: PremierLeagueNight[] = [
  { night: 1, date: "2027-02-04", city: "Glasgow", venue: "OVO Hydro" },
  { night: 2, date: "2027-02-11", city: "Berlin", venue: "Uber Arena" },
  { night: 3, date: "2027-02-18", city: "Newcastle", venue: "Utilita Arena" },
  { night: 4, date: "2027-02-25", city: "Belfast", venue: "The O2 Belfast" },
  { night: 5, date: "2027-03-04", city: "Cardiff", venue: "Utilita Arena" },
  { night: 6, date: "2027-03-11", city: "Nottingham", venue: "Motorpoint Arena" },
  { night: 7, date: "2027-03-18", city: "Dublin", venue: "3Arena" },
  { night: 8, date: "2027-03-25", city: "Antwerp", venue: "AFAS Dome" },
  { night: 9, date: "2027-04-01", city: "Brighton", venue: "Brighton Centre" },
  { night: 10, date: "2027-04-08", city: "Manchester", venue: "AO Arena" },
  { night: 11, date: "2027-04-15", city: "Rotterdam", venue: "Rotterdam Ahoy" },
  { night: 12, date: "2027-04-22", city: "Liverpool", venue: "M&S Bank Arena" },
  { night: 13, date: "2027-04-29", city: "Birmingham", venue: "Utilita Arena" },
  { night: 14, date: "2027-05-06", city: "Leeds", venue: "first direct arena" },
  { night: 15, date: "2027-05-13", city: "Aberdeen", venue: "P&J Live" },
  { night: 16, date: "2027-05-20", city: "Sheffield", venue: "Utilita Arena" },
  { night: 17, date: "2027-05-27", city: "London", venue: "The O2", finals: true },
];
