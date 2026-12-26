// Reads misas.org for the site's places at build time and publishes what it found in
// misas-check.json: the misas.org times of one ordinary week, next to the site's own times
// for that week. Nothing is compared here, so the editor and the monthly email can each
// diff against the data they trust.
//
// misas.org is read through the same quick-find proxy the editor uses: for a date it returns
// the parishes around a point with the Masses held that day.
import fs from "fs";

const API = "https://5ejmibz3st5c2bwdloszdeck3u0qauwt.lambda-url.eu-west-1.on.aws/quick-find";
const OUT = "./docs/public/misas-check.json";
const DAY = 86400000;
const RADIUS_M = 15000;
const CLUSTER_M = 10000;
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
  if (place.misasId) return parishes.find((p) => String(p.id) === String(place.misasId)) || null;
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

async function fetchDay(fetchFn, pos, date) {
  const res = await fetchFn(`${API}?lat=${pos.lat}&lon=${pos.lon}&radius=${RADIUS_M}&date=${date}`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`misas.org ${res.status}`);
  const data = (await res.json())?.morg?.data;
  if (!Array.isArray(data)) throw new Error("misas.org: unexpected answer");
  return data;
}

const unique = (times) => [...new Set(times.map(normTime).filter(Boolean))].sort();

/** The content of misas-check.json, or null when there is nothing to check. Throws if misas.org fails. */
export async function checkMisas(config, events, { now = new Date(), fetchFn = fetch } = {}) {
  const massType = list(config?.["event-types"]?.list).find((t) => fold(t?.id) === "mass");
  // Imported calendars may not name their place as the site does: comparing would give false alarms.
  if (list(massType?.calendar).some(Boolean)) return null;

  const masses = list(events).filter((e) => e?.type === "mass");
  const places = list(config?.info?.places)
    .map((p) => ({ ...p, pos: position(p?.geo) }))
    .filter((p) => p.pos);
  for (const p of places) p.events = masses.filter((e) => list(e.locations).some((l) => fold(l) === fold(p.name)));
  const checked = places.filter((p) => p.events.length);
  if (!checked.length) return null;

  const week = ordinaryWeek(now);
  const clusters = [];
  for (const p of checked) {
    const c = clusters.find((x) => meters(x.pos, p.pos) <= CLUSTER_M);
    if (c) c.places.push(p);
    else clusters.push({ pos: p.pos, places: [p] });
  }

  const result = { ok: true, checkedAt: iso(now.getTime()), week, places: [], unmatched: [] };
  for (const cluster of clusters) {
    const byDay = [];
    for (const date of week) byDay.push(await fetchDay(fetchFn, cluster.pos, date));
    const parishes = [...new Map(byDay.flat().map((p) => [String(p.id), p])).values()];
    for (const place of cluster.places) {
      const parish = matchParish(place, parishes);
      if (!parish) {
        result.unmatched.push(place.name);
        continue;
      }
      const id = String(parish.id);
      const misas = {};
      const web = {};
      week.forEach((date, i) => {
        misas[date] = unique(byDay[i].filter((p) => String(p.id) === id).flatMap((p) => list(p.mass)).map((m) => m.time));
        web[date] = unique(place.events.filter((e) => occursOn(e, date)).flatMap((e) => list(e.times)));
      });
      result.places.push({ id: place.id, name: place.name, address: place.address || "", misasId: id, misas, web });
    }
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
