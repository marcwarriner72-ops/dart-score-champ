/**
 * Player nationality flags (Marc, 26 Dec 2026).
 * Name -> country code from the pdc_players top-64 table, plus verified
 * Round 3 players outside the top 64 (Gawlas CZ, Dekker NO, Leung HK,
 * Greaves/Self/Drayton England — PDC field list). Unknown player = no
 * flag, never a wrong flag.
 * Flags are bundled inline SVGs: England/Scotland/Wales subdivision
 * emoji don't render on many Android phones, and data-URI images draw
 * into the poster canvas without tainting it.
 */

const PLAYER_COUNTRY: Record<string, string> = {
  "Adam Gawlas": "CZ",
  "Alan Soutar": "GB-SCT",
  "Andrew Gilding": "GB-ENG",
  "Archie Self": "GB-ENG",
  "Beau Greaves": "GB-ENG",
  "Bradley Brooks": "GB-ENG",
  "Brendan Dolan": "GB-NIR",
  "Callan Rydz": "GB-ENG",
  "Cam Crabtree": "GB-ENG",
  "Cameron Menzies": "GB-SCT",
  "Chris Dobey": "GB-ENG",
  "Connor Scutt": "GB-ENG",
  "Cor Dekker": "NO",
  "Cristo Reyes": "ES",
  "Damon Heta": "AU",
  "Danny Noppert": "NL",
  "Daryl Gurney": "GB-NIR",
  "Dave Chisnall": "GB-ENG",
  "Dirk van Duijvenbode": "NL",
  "Gabriel Clemens": "DE",
  "Gary Anderson": "GB-SCT",
  "Gerwyn Price": "GB-WLS",
  "Gian van Veen": "NL",
  "Ian White": "GB-ENG",
  "Jack Drayton": "GB-ENG",
  "James Hurrell": "GB-ENG",
  "James Wade": "GB-ENG",
  "Jeffrey de Graaf": "SE",
  "Jermaine Wattimena": "NL",
  "Joe Cullen": "GB-ENG",
  "Jonny Clayton": "GB-WLS",
  "Josh Rock": "GB-NIR",
  "Justin Hood": "GB-ENG",
  "Karel Sedl\u00e1\u010dek": "CZ",
  "Keane Barry": "IE",
  "Kevin Doets": "NL",
  "Kim Huybrechts": "BE",
  "Krzysztof Ratajski": "PL",
  "Lukas Wenig": "DE",
  "Luke Humphries": "GB-ENG",
  "Luke Littler": "GB-ENG",
  "Luke Woodhouse": "GB-ENG",
  "Madars Razma": "LV",
  "Maik Kuivenhoven": "NL",
  "Man Lok Leung": "HK",
  "Martin Schindler": "DE",
  "Max Hopp": "DE",
  "Mensur Suljovi\u0107": "AT",
  "Michael Smith": "GB-ENG",
  "Michael van Gerwen": "NL",
  "Mickey Mansell": "GB-NIR",
  "Mike De Decker": "BE",
  "Nathan Aspinall": "GB-ENG",
  "Niels Zonneveld": "NL",
  "Niko Springer": "DE",
  "Peter Wright": "GB-SCT",
  "Raymond van Barneveld": "NL",
  "Ricardo Pietreczko": "DE",
  "Richard Veenstra": "NL",
  "Ricky Evans": "GB-ENG",
  "Ritchie Edhouse": "GB-ENG",
  "Rob Cross": "GB-ENG",
  "Ross Smith": "GB-ENG",
  "Ryan Joyce": "GB-ENG",
  "Ryan Searle": "GB-ENG",
  "Scott Williams": "GB-ENG",
  "Sebastian Bia\u0142ecki": "PL",
  "Stephen Bunting": "GB-ENG",
  "Wessel Nijman": "NL",
  "William O'Connor": "IE",
};

const LABELS: Record<string, string> = {
  "GB-ENG": "England", "GB-SCT": "Scotland", "GB-WLS": "Wales",
  "GB-NIR": "Northern Ireland", NL: "Netherlands", DE: "Germany",
  PL: "Poland", CZ: "Czechia", NO: "Norway", HK: "Hong Kong",
  BE: "Belgium", IE: "Ireland", AT: "Austria", AU: "Australia",
  ES: "Spain", LV: "Latvia", SE: "Sweden",
};

export function playerCountryCode(name: string): string | null {
  return PLAYER_COUNTRY[name.trim()] ?? null;
}

export function playerCountryLabel(name: string): string | null {
  const code = playerCountryCode(name);
  return code ? (LABELS[code] ?? code) : null;
}

function stripes(colors: string[], vertical = false): string {
  const n = colors.length;
  return colors
    .map((c, i) =>
      vertical
        ? `<rect x="${(i * 60) / n}" width="${60 / n}" height="40" fill="${c}"/>`
        : `<rect y="${(i * 40) / n}" width="60" height="${40 / n}" fill="${c}"/>`,
    )
    .join("");
}

function flagBody(code: string): string | null {
  switch (code) {
    case "GB-ENG":
      return `<rect width="60" height="40" fill="#fff"/><rect x="25" width="10" height="40" fill="#ce1124"/><rect y="15" width="60" height="10" fill="#ce1124"/>`;
    case "GB-SCT":
      return `<rect width="60" height="40" fill="#0065bf"/><path d="M0 0L60 40M60 0L0 40" stroke="#fff" stroke-width="8"/>`;
    case "GB-WLS":
      return `<rect width="60" height="20" fill="#fff"/><rect y="20" width="60" height="20" fill="#00ad36"/><path d="M22 26l4-9 3 5 5-3-2 6 6 1-6 3 2 5-6-3-4 4-1-6-6 1 4-4z" fill="#d21034"/>`;
    case "GB-NIR":
      return `<rect width="60" height="40" fill="#fff"/><rect x="26" width="8" height="40" fill="#ce1124"/><rect y="16" width="60" height="8" fill="#ce1124"/><circle cx="30" cy="20" r="6" fill="#f8c51c"/><circle cx="30" cy="20" r="3" fill="#ce1124"/>`;
    case "NL": return stripes(["#ae1c28", "#fff", "#21468b"]);
    case "DE": return stripes(["#000", "#dd0000", "#ffce00"]);
    case "PL": return stripes(["#fff", "#dc143c"]);
    case "AT": return stripes(["#ef3340", "#fff", "#ef3340"]);
    case "BE": return stripes(["#000", "#fdda24", "#ef3340"], true);
    case "IE": return stripes(["#169b62", "#fff", "#ff883e"], true);
    case "ES":
      return `<rect width="60" height="40" fill="#f1bf00"/><rect width="60" height="10" fill="#aa151b"/><rect y="30" width="60" height="10" fill="#aa151b"/>`;
    case "LV":
      return `<rect width="60" height="40" fill="#9e3039"/><rect y="16" width="60" height="8" fill="#fff"/>`;
    case "CZ":
      return `<rect width="60" height="20" fill="#fff"/><rect y="20" width="60" height="20" fill="#d7141a"/><path d="M0 0L30 20L0 40z" fill="#11457e"/>`;
    case "NO":
      return `<rect width="60" height="40" fill="#ba0c2f"/><rect x="16" width="12" height="40" fill="#fff"/><rect y="14" width="60" height="12" fill="#fff"/><rect x="19" width="6" height="40" fill="#00205b"/><rect y="17" width="60" height="6" fill="#00205b"/>`;
    case "SE":
      return `<rect width="60" height="40" fill="#006aa7"/><rect x="17" width="8" height="40" fill="#fecc00"/><rect y="16" width="60" height="8" fill="#fecc00"/>`;
    case "HK":
      return `<rect width="60" height="40" fill="#de2910"/><g fill="#fff"><circle cx="30" cy="13" r="4"/><circle cx="37" cy="19" r="4"/><circle cx="34" cy="27" r="4"/><circle cx="26" cy="27" r="4"/><circle cx="23" cy="19" r="4"/></g>`;
    case "AU":
      return `<rect width="60" height="40" fill="#00247d"/><g fill="#fff"><circle cx="14" cy="30" r="3"/><circle cx="44" cy="10" r="2.4"/><circle cx="50" cy="18" r="2.4"/><circle cx="44" cy="26" r="2.4"/><circle cx="38" cy="18" r="2.4"/><circle cx="47" cy="33" r="2"/></g><path d="M0 0h28v18H0z" fill="#00247d"/><path d="M0 0l28 18M28 0L0 18" stroke="#fff" stroke-width="3"/><rect x="11" width="6" height="18" fill="#fff"/><rect y="6" width="28" height="6" fill="#fff"/><rect x="12.5" width="3" height="18" fill="#cf142b"/><rect y="7.5" width="28" height="3" fill="#cf142b"/>`;
    default:
      return null;
  }
}

/** Data-URI SVG flag for a country code, or null if we don't draw it. */
export function flagImageSrc(code: string | null): string | null {
  if (!code) return null;
  const body = flagBody(code);
  if (!body) return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40">${body}<rect width="59" height="39" x="0.5" y="0.5" fill="none" stroke="rgba(0,0,0,0.25)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function playerFlagSrc(name: string): string | null {
  return flagImageSrc(playerCountryCode(name));
}
