// I1: the answers bank holds US work-authorization / sponsorship answers. They only apply to jobs we can
// recognise as US (or with no place named at all). Anything unrecognised is "not US" → needs you.

const US_STATES = [
  "alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut", "delaware", "florida", "georgia",
  "hawaii", "idaho", "illinois", "indiana", "iowa", "kansas", "kentucky", "louisiana", "maine", "maryland",
  "massachusetts", "michigan", "minnesota", "mississippi", "missouri", "montana", "nebraska", "nevada", "new hampshire",
  "new jersey", "new mexico", "new york", "north carolina", "north dakota", "ohio", "oklahoma", "oregon", "pennsylvania",
  "rhode island", "south carolina", "south dakota", "tennessee", "texas", "utah", "vermont", "virginia", "washington",
  "west virginia", "wisconsin", "wyoming", "district of columbia",
];
const US_ABBR = "al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc";
const US_CITIES = [
  "nyc", "san francisco", "sf bay area", "bay area", "seattle", "austin", "boston", "chicago", "los angeles", "denver",
  "atlanta", "dallas", "houston", "miami", "san diego", "san jose", "palo alto", "mountain view", "menlo park",
  "sunnyvale", "redwood city", "oakland", "portland", "philadelphia", "pittsburgh", "phoenix", "salt lake city",
  "minneapolis", "detroit", "nashville", "raleigh", "durham", "boulder", "brooklyn", "manhattan", "jersey city",
];
const STATE_NAMES = new Set(US_STATES);
const STATE_ABBRS = new Set(US_ABBR.split("|"));
const CITY_NAMES = new Set([...US_CITIES, "new york", "new york city", "washington"]); // "New York, NY", "Washington, DC"

// Work-mode words and US markers carry no place information; strip them (longest first).
const STRIP = /\banywhere in the (us|usa|u\.s\.|united states)\b|\bus-based\b|\bus based\b|\bunited states of america\b|\bunited states\b|\bu\.s\.a\.?|\bu\.s\.|\busa\b|\bus\b|\bremote\b|\bhybrid\b|\bon-?site\b|\bonly\b/g;

/** One comma/dash-separated piece: a US state, a listed US city, or "<listed city> <ST>". */
function usPiece(piece: string, prev: string | null): boolean {
  if (STATE_NAMES.has(piece) || CITY_NAMES.has(piece)) return true;
  if (STATE_ABBRS.has(piece)) return prev !== null && CITY_NAMES.has(prev); // "<City>, <ST>": a bare code is not enough
  const m = /^(.+) ([a-z]{2})$/.exec(piece);
  return !!m && CITY_NAMES.has(m[1]) && STATE_ABBRS.has(m[2]);
}

/**
 * ALLOWLIST (wave 2): true only when, after removing work-mode words and US markers, nothing is left
 * or only recognised US states / listed US cities / "<City>, <ST>" remain. Everything else (any other
 * country, province or city, "Anywhere", "Global", a bare "IN") is not US → eligibility needs you.
 */
export function isUsOrUnknownLocation(location: string | null | undefined): boolean {
  const loc = (location ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!loc) return true;
  const pieces = loc
    .replace(STRIP, " , ")
    .split(/[,;/|()[\]–—-]|\bor\b|\band\b|&/)
    .map((x) => x.replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  let prev: string | null = null;
  for (const piece of pieces) {
    if (!usPiece(piece, prev)) return false;
    prev = piece;
  }
  return true;
}
