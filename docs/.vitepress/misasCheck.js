// Identifies the site's places on misas.org and publishes what it found in misas-check.json:
// for one ordinary week, the misas.org times next to the site's own. Nothing is compared
// here, so the editor and the monthly email can each diff against the data they trust.
//
// Two misas.org endpoints (server side, so no CORS proxy is needed): parishsearch lists the
// churches around a point, with or without Mass times; parishbyuri gives one church's whole
// timetable by season, plus its contact details.
import fs from "fs";

const API = "https://misas.org/api";
const OUT = "./docs/public/misas-check.json";
const DAY = 86400000;
const SEARCH_M = 25000; // results come nearest first, 20 a page
const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
// Fixed holidays (MM-DD) whose timetables differ from an ordinary week.
const HOLIDAYS = ["03-19", "07-25", "08-15", "10-12", "11-01", "12-03", "12-06", "12-08"];

const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const toISO = (s) => (String(s).includes("/") ? String(s).split("/").reverse().map((p) => p.padStart(2, "0")).join("-") : String(s).slice(0, 10));

export function normTime(value) {
  const m = /^\s*(\d{1,2})[:.](\d{2})/.exec(String(value ?? ""));
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : "";
}

/** Easter Sunday of a year, as ms UTC. */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1);
}

function isSpecial(ms) {
  const md = iso(ms).slice(5);
  const e = easter(new Date(ms).getUTCFullYear());
  return HOLIDAYS.includes(md) || md >= "12-22" || md <= "01-07" || (ms >= e - 7 * DAY && ms <= e + DAY);
}

/** The first Monday-to-Sunday week after `now` without holidays, as 7 ISO dates. */
export function ordinaryWeek(now = new Date()) {
  let start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + DAY;
  while (new Date(start).getUTCDay() !== 1) start += DAY;
  for (;;) {
    const week = Array.from({ length: 7 }, (_, i) => start + i * DAY);
    if (!week.some(isSpecial)) return week.map(iso);
    start += 7 * DAY;
  }
}

function position(value) {
  const [lat, lon] = String(value ?? "").split(",").map((s) => parseFloat(s));
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}

export function meters(a, b) {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.hypot(x, y) * 6371000;
}

const GENERIC = new Set(["iglesia", "parroquia", "eliza", "parrokia", "ermita", "capilla", "san", "santa", "santo", "nuestra", "senora", "del", "las", "los"]);
const words = (s) => fold(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !GENERIC.has(w));

/** The misas.org parish of a place, or null when there is none or several could be it. */
export function matchParish(place, parishes) {
  const saved = place.misasId && parishes.find((p) => String(p.id) === String(place.misasId));
  if (saved) return saved;
  const near = parishes
    .map((p) => ({ p, d: meters(place.pos, { lat: Number(p.lat), lon: Number(p.long) }) }))
    .filter((x) => x.d <= 200);
  const close = near.filter((x) => x.d <= 50);
  if (close.length === 1) return close[0].p;
  const mine = words(place.name);
  const named = near.filter((x) => words(x.p.name).some((w) => mine.includes(w)));
  return named.length === 1 ? named[0].p : null;
}

/** Whether an event of buildEvents/fetchCalendar happens on `date` (YYYY-MM-DD). */
export function occursOn(ev, date) {
  if (list(ev.exceptions).filter(Boolean).map(toISO).includes(date)) return false;
  const dates = list(ev.dates).filter(Boolean).map(toISO).sort();
  if (dates.includes(date)) return true;
  const d = new Date(date);
  if (!list(ev.byday).some((r) => String(r).toUpperCase() === DAYS[d.getUTCDay()])) return false;
  const weeks = list(ev.byweek).map((w) => String(w).toUpperCase()).filter((w) => /^WEEK[1-5]$/.test(w));
  if (weeks.length && !weeks.includes(`WEEK${Math.ceil(d.getUTCDate() / 7)}`)) return false;
  // A recurring event with upcoming dates starts at the first one.
  return !dates.length || date >= dates[0];
}

async function getJSON(fetchFn, url) {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(10000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`misas.org ${res.status}`);
  return res.json();
}

async function nearby(fetchFn, { lat, lon }) {
  const pos = `[${lon},${lat},${SEARCH_M}]`;
  const data = await getJSON(fetchFn, `${API}/parishsearch?sortbypos=${pos}&country=es&pos=${pos}`);
  if (!Array.isArray(data?.pars)) throw new Error("misas.org: unexpected answer");
  return data.pars;
}

/** The Masses of the season a date falls in (periods run from month/day to month/day). */
export function seasonMasses(parish, date) {
  const md = (p) => p.month * 100 + p.day;
  const day = Number(date.slice(5, 7)) * 100 + Number(date.slice(8, 10));
  const periods = list(parish?.periods);
  const period = periods.find((p) => {
    if (!p.begin?.month || !p.end?.month) return true;
    const from = md(p.begin);
    const to = md(p.end);
    return from <= to ? day >= from && day <= to : day >= from || day <= to;
  });
  return list(period?.masses);
}

/** misas.org times on a date of an ordinary week. Days: 0-6 from Sunday, 7-8 vigils. */
export function misasTimes(parish, date) {
  const weekday = new Date(date).getUTCDay();
  const codes = weekday === 6 ? [6, 7, 8] : [weekday];
  return unique(seasonMasses(parish, date).filter((m) => list(m.days).some((d) => codes.includes(d))).map((m) => m.time));
}

/** Contact details of a parish, as a list like the site's own `social`. */
export function parishContacts(parish) {
  return ["telephone", "email", "web", "facebook", "youtube", "instagram", "twitter"].map((k) => String(parish?.[k] ?? "").trim()).filter(Boolean);
}

const unique = (times) => [...new Set(times.map(normTime).filter(Boolean))].sort();

async function findParish(fetchFn, place) {
  let uri = place.misasUri;
  if (!uri) uri = matchParish(place, await nearby(fetchFn, place.pos))?.uri;
  return uri ? getJSON(fetchFn, `${API}/parishbyuri/${encodeURIComponent(uri)}`) : null;
}

/** The content of misas-check.json, or null when there is nothing to check. Throws if misas.org fails. */
export async function checkMisas(config, events, { now = new Date(), fetchFn = fetch } = {}) {
  const massType = list(config?.["event-types"]?.list).find((t) => fold(t?.id) === "mass");
  // Imported calendars may not name their place as the site does: identify, but do not compare.
  const imported = list(massType?.calendar).some(Boolean);
  const masses = imported ? [] : list(events).filter((e) => e?.type === "mass");

  const places = list(config?.info?.places)
    .map((p) => ({ ...p, pos: position(p?.geo) }))
    .filter((p) => p.pos || p.misasUri);
  if (!places.length) return null;

  const week = ordinaryWeek(now);
  const result = { ok: true, checkedAt: iso(now.getTime()), week, places: [], identified: [], unmatched: [] };
  for (const place of places) {
    const mine = masses.filter((e) => list(e.locations).some((l) => fold(l) === fold(place.name)));
    const parish = await findParish(fetchFn, place);
    if (!parish) {
      if (mine.length) result.unmatched.push(place.name);
      continue;
    }
    const found = { id: place.id, name: place.name, misasUri: parish.uri, social: parishContacts(parish) };
    // Without Masses of its own (a hall next to a church, say) there is nothing to compare.
    if (!mine.length) {
      result.identified.push(found);
      continue;
    }
    const misas = {};
    const web = {};
    for (const date of week) {
      misas[date] = misasTimes(parish, date);
      web[date] = unique(mine.filter((e) => occursOn(e, date)).flatMap((e) => list(e.times)));
    }
    result.places.push({ ...found, address: place.address || "", misas, web });
  }
  return result;
}

/** Build step: never fails the build. */
export async function writeMisasCheck(config, events) {
  let result;
  try {
    result = await checkMisas(config, events);
  } catch (e) {
    console.warn("misas: check failed:", e.message);
    result = { ok: false, checkedAt: iso(Date.now()) };
  }
  if (result) fs.writeFileSync(OUT, JSON.stringify(result));
}
