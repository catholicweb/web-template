// Reads the misas.org timetable of the places that have a misasUri (set in the editor; nothing
// is identified here) and publishes misas-check.json: for one ordinary week, the misas.org
// times next to the site's own. Nothing is compared here, so the editor and the monthly email
// can each diff against the data they trust.
import fs from "fs";
import { inMonthWeeks, weekOrdinal } from "./recurrence.js";

const API = "https://misas.org/api";
const OUT = "./docs/public/misas-check.json";
const DAY = 86400000;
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

/** Whether an event of buildEvents/fetchCalendar happens on `date` (YYYY-MM-DD). */
export function occursOn(ev, date) {
  if (list(ev.exceptions).filter(Boolean).map(toISO).includes(date)) return false;
  const dates = list(ev.dates).filter(Boolean).map(toISO).sort();
  if (dates.includes(date)) return true;
  const d = new Date(date);
  if (!list(ev.byday).some((r) => String(r).toUpperCase() === DAYS[d.getUTCDay()])) return false;
  const weeks = list(ev.byweek).map(weekOrdinal).filter((n) => n !== null);
  if (!inMonthWeeks(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), weeks)) return false;
  // A summer / winter timetable only happens in its months.
  if (list(ev.bymonth).length && !list(ev.bymonth).includes(d.getUTCMonth() + 1)) return false;
  // A recurring event with upcoming dates starts at the first one.
  return !dates.length || date >= dates[0];
}

async function getJSON(fetchFn, url) {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(10000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`misas.org ${res.status}`);
  return res.json();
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
  return timesOn(seasonMasses(parish, date), date, "time");
}

/** misas.org adoration on a date. It has no seasons (only free-text comments); only the start is compared. */
export function adorationTimes(parish, date) {
  return timesOn(list(parish?.adorations), date, "begin");
}

function timesOn(items, date, key) {
  const weekday = new Date(date).getUTCDay();
  const codes = weekday === 6 ? [6, 7, 8] : [weekday];
  return slots(items.filter((m) => list(m.days).some((d) => codes.includes(d))).map((m) => [m[key], misasWeeks(m)]));
}

// Adoration has no fixed type id: it is recognised by the name of the type or of the event.
const saysAdoration = (...names) => names.some((n) => fold(n).includes("adora"));

const EVERY = [1, 2, 3, 4, 5];

/**
 * [[time, weeks]] (no weeks = every week) -> sorted entries, one per time: "19:00", or
 * "19:00@1,3" when it is only on those weeks of the month (-1 = the last one).
 */
function slots(pairs) {
  const byTime = new Map();
  for (const [time, weeks] of pairs) {
    const t = normTime(time);
    if (!t) continue;
    const set = byTime.get(t) || new Set();
    for (const w of weeks.length ? weeks : EVERY) set.add(w);
    byTime.set(t, set);
  }
  return [...byTime]
    .map(([t, set]) => (EVERY.every((w) => set.has(w)) ? t : `${t}@${[...set].sort((a, b) => a - b).join()}`))
    .sort();
}

/** `weeks` counts from the start of the month, `weeks_negative` from its end. */
const misasWeeks = (m) => [
  ...[].concat(m.weeks || []).map(Number).filter((w) => w >= 1 && w <= 5),
  ...[].concat(m.weeks_negative || []).map(Number).filter(Boolean).map((w) => -Math.abs(w)),
];

// misas.org writes "last" as a negative week, like this (-1).
const weeksOf = (ev) => list(ev.byweek).map(weekOrdinal).filter((n) => n !== null);

/** The content of misas-check.json, or null when there is nothing to check. Throws if misas.org fails. */
export async function checkMisas(config, events, { now = new Date(), fetchFn = fetch, pages } = {}) {
  const massType = list(config?.["event-types"]?.list).find((t) => fold(t?.id) === "mass");
  // Imported calendars may not name their place as the site does: comparing would give false alarms.
  const imported = (t) => list(t?.calendar).some(Boolean);
  if (imported(massType)) return null;
  const adorationTypes = list(config?.["event-types"]?.list).filter((t) => saysAdoration(t?.id, t?.label, t?.defaults?.title, t?.defaults?.name));
  const adorationIds = adorationTypes.map((t) => fold(t?.id));
  // Only repeating events: the comparison is of weekly patterns, so one-off Masses are left out.
  const repeats = (e) => list(e.byday).some((r) => DAYS.includes(String(r).toUpperCase()));
  const repeating = list(events).filter((e) => e && repeats(e));
  const masses = repeating.filter((e) => e.type === "mass");
  const adorations = adorationTypes.some(imported)
    ? null
    : repeating.filter((e) => e.type !== "mass" && (adorationIds.includes(fold(e.type)) || saysAdoration(e.type, e.title)));

  const week = ordinaryWeek(now);
  const result = { ok: true, version: 2, checkedAt: iso(now.getTime()), week, places: [], unmatched: [] };
  for (const place of list(config?.info?.places)) {
    const here = (e) => list(e.locations).some((l) => fold(l) === fold(place.name));
    const mine = masses.filter(here);
    const adoring = list(adorations).filter(here);
    const parish = place.misasUri ? await getJSON(fetchFn, `${API}/parishbyuri/${encodeURIComponent(place.misasUri)}`) : null;
    if (!parish) {
      // Without a uri nor events there may be nothing on either side: not worth reporting.
      if (place.misasUri || mine.length || adoring.length) result.unmatched.push(place.name);
      continue;
    }
    const byDate = (times) => Object.fromEntries(week.map((date) => [date, times(date)]));
    // The weeks of the month are part of each time, so they do not filter the day here.
    const siteTimes = (evs) => byDate((date) => slots(evs.filter((e) => occursOn({ ...e, byweek: [] }, date)).flatMap((e) => list(e.times).map((t) => [t, weeksOf(e)]))));
    // Compared even with no Masses on the site: misas.org may have some.
    // `page` is the place's own page on the site, for the correction e-mail.
    const entry = { id: place.id, name: place.name, address: place.address || "", misasUri: place.misasUri, misas: byDate((d) => misasTimes(parish, d)), web: siteTimes(mine) };
    if (adorations) {
      const adoration = {
        misas: byDate((d) => adorationTimes(parish, d)),
        web: siteTimes(adoring),
        notes: [...new Set([...list(parish.adorations).map((a) => a.comments), parish.adorations_comment].filter(Boolean))],
      };
      if ([adoration.misas, adoration.web].some((side) => Object.values(side).some((t) => t.length))) entry.adoration = adoration;
    }
    if (pages?.get(place.name)) entry.page = pages.get(place.name);
    // Not compared yet: kept to compare the events of feast days later.
    if (parish.feasts) entry.feasts = parish.feasts;
    result.places.push(entry);
  }
  return result.places.length || result.unmatched.length ? result : null;
}

/** Build step: never fails the build. */
export async function writeMisasCheck(config, events, pages) {
  // Each place's own page, for the editor: it is the website Google and misas.org should show.
  if (pages) fs.writeFileSync("./docs/public/place-pages.json", JSON.stringify(Object.fromEntries(pages)));
  let result;
  try {
    result = await checkMisas(config, events, { pages });
  } catch (e) {
    console.warn("misas: check failed:", e.message);
    result = { ok: false, checkedAt: iso(Date.now()) };
  }
  if (result) fs.writeFileSync(OUT, JSON.stringify(result));
}
