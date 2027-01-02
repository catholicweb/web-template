// events.jsonld: Mass, adoration and confession times as schema.org Events.
// The contract with consumers is EVENTS_FEED.md. Pure module (no I/O).
//
// Recurring celebrations carry an eventSchedule; single ones a startDate. Only rules
// a Schedule cannot express are listed date by date. It reads the raw sources (config
// + ICS text) because the events built for the website lose "biweekly", "monthly",
// "yearly", vigils and the start date of a series.
import crypto from "node:crypto";
import ICAL from "ical.js";
import { buildDefaultMap, buildTypeTitles, mergeDefaults, findPlace, findPlaceByName, toArray } from "./calendar-core.js";
import { buildRules, matches, parseDate, parseTime } from "./ics.js";
import { isWeekToken, seasonMonths, seasonOf, isHolyToken, holyDatesFor, holyDays, HOLY_DAY, HOLY_EVE } from "./recurrence.js";
import { toIsoWithOffset, parseGeo } from "./seo.js";
import { slugify } from "./utils.js";
import { TYPE_URIS, postalAddress } from "./schemaShared.js";

export { TYPE_URIS, postalAddress };

export const FEED_FILE = "events.jsonld";
export const FEED_DAYS = 90;
// TYPE_URIS (calendar event type id -> Wikidata item published as additionalType) lives in schemaShared.js.
export const FEED_TYPES = Object.keys(TYPE_URIS);

const TZ = "Europe/Madrid";
const DAY_MS = 86400000;
const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SCHEMA = "https://schema.org/";
const CHECK_DAYS = 800; // how far ahead an imported rule is compared with its schedule
const EDITOR_EPOCH = "2020-01-06"; // the editor's anchor for "biweekly" without a date
const EMPTY_HOLY = { days: [], eves: [] };

// Holy days (editor tokens `fe` / `ve`). Their schedules say "byDay: HolyDay" and the dates are published on
// the HolyDay node itself, so they live under their own key: a reader that expands `eventSchedule` without
// knowing HolyDay could otherwise turn them into a celebration every day. Readers that know the key use it;
// everyone else gets the same celebrations as dated events (`superEvent` = the event that carries the schedule).
export const HOLY_SCHEDULE = "holyDaySchedule";
export const VOCAB = "https://parroquia.app/vocab#";
const HOLY_CONTEXT = { [HOLY_SCHEDULE]: VOCAB + HOLY_SCHEDULE, date: { "@id": VOCAB + "date", "@type": "http://www.w3.org/2001/XMLSchema#date" } };
const HOLY_NODES = {
  [HOLY_DAY]: {
    id: "HolyDay",
    name: "Holy day",
    description:
      "Days of liturgical celebration (solemnities, feasts and holy days of obligation) of this parish. A schedule whose byDay is this day applies on every date listed in `date`.",
  },
  [HOLY_EVE]: {
    id: "HolyDayEve",
    name: "Eve of a holy day",
    description: "The evening before each holy day (anticipated Mass). A schedule whose byDay is this day applies on every date listed in `date`.",
  },
};
const WEEKDAY = /^([+-]?\d)?(mo|tu|we|th|fr|sa|su)$/;
// Names of the seasons' schedules. `identifier` (propertyID "season") is the key to read; the name is for people.
const SEASON_NAMES = { summer: "Summer schedule", winter: "Winter schedule" };

// Language names (as the editor lets people type them) -> BCP 47. Never guess from the first two letters:
// "Gallego" would be "ga" (Irish) and "Portugués" "po".
const LANGUAGES = {
  espanol: "es", castellano: "es", spanish: "es", euskara: "eu", euskera: "eu", vasco: "eu", basque: "eu",
  ingles: "en", english: "en", frances: "fr", francais: "fr", french: "fr", aleman: "de", deutsch: "de", german: "de",
  italiano: "it", italian: "it", portugues: "pt", portuguese: "pt", catalan: "ca", catala: "ca", gallego: "gl", galego: "gl",
  latin: "la", polaco: "pl", polish: "pl", rumano: "ro", romanian: "ro", ucraniano: "uk", ukrainian: "uk", arabe: "ar", arabic: "ar",
};
const CODE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
/** "Español:es" | "es" | "Gallego" -> BCP 47 code, or undefined when it cannot be told. */
export function languageCode(language) {
  if (typeof language !== "string" || !language.trim()) return undefined;
  const [label, code] = language.split(":").map((x) => x.trim());
  if (code && CODE.test(code)) return code;
  const folded = label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return LANGUAGES[folded] || (CODE.test(label) ? label : undefined);
}
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // not localeCompare: the order must not depend on the machine's ICU

// postalAddress (free-text address -> schema.org PostalAddress) lives in schemaShared.js.

// A published copy is served in place of nothing for this long; after that a missing feed is the honest answer.
export const FEED_MAX_AGE_DAYS = 30;
const feedNode = (feed) => (Array.isArray(feed?.["@graph"]) ? feed["@graph"].find((n) => n?.["@type"] === "DataFeed") : undefined);
// What a consumer can see changing, without the two stamps that change on every build.
const content = (feed) =>
  JSON.stringify({ ...feed, "@graph": feed["@graph"].map((n) => (n?.["@type"] === "DataFeed" ? { ...n, dateModified: undefined, temporalCoverage: undefined } : n)) });

/**
 * The previously published feed, when it is valid and was built at most FEED_MAX_AGE_DAYS ago, else null.
 * Meant to be served when this build cannot produce a feed (a calendar could not be read, an error).
 */
export function lastGoodFeed(previous, now = new Date()) {
  const built = Date.parse(`${String(feedNode(previous)?.temporalCoverage ?? "").split("/")[0]}T00:00:00Z`);
  if (!Number.isFinite(built)) return null;
  const age = (now.getTime() - built) / DAY_MS;
  return age >= -1 && age <= FEED_MAX_AGE_DAYS ? previous : null;
}

const pad = (n) => String(n).padStart(2, "0");
const isoDay = ({ y, m, d }) => `${y}-${pad(m)}-${pad(d)}`;
const toDay = (value) => {
  const p = parseDate(value);
  return p ? isoDay(p) : null;
};
const ms = (iso) => Date.parse(`${iso}T00:00:00Z`);
const addDays = (iso, n) => new Date(ms(iso) + n * DAY_MS).toISOString().slice(0, 10);
const monday = (iso) => ms(iso) - ((new Date(ms(iso)).getUTCDay() + 6) % 7) * DAY_MS;
const madridDay = (date) => date.toLocaleDateString("en-CA", { timeZone: TZ });
const madridTime = (date) => date.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Days (YYYY-MM-DD, within `window`) of one native event, type defaults already merged. */
export function nativeDays(e, window, warn = () => {}, holy = EMPTY_HOLY) {
  const dates = toArray(e.date).map(toDay).filter(Boolean).sort();
  const tokens = toArray(e.rrule).join(",").toLowerCase().split(",").map((t) => t.trim()).filter((t) => t && t !== "never");
  const except = new Set(toArray(e.except).map(toDay));
  const days = new Set(dates);

  if (tokens.length) {
    const has = (t) => tokens.includes(t);
    const weeks = tokens.filter(isWeekToken);
    // "fe" (holy days) and "ve" (their eves) are dates of the site's list, not weekdays.
    const weekdays = tokens.filter((t) => WEEKDAY.test(t)).map((t) => t.toUpperCase());
    const rules = buildRules(weekdays, weeks);
    const unknown = tokens.filter((t) => !WEEKDAY.test(t) && !/^(fe|ve|week[1-5]|weeklast|summer|winter|biweekly|monthly|yearly)$/.test(t));
    if (unknown.length) warn(`unknown recurrence "${unknown.join(", ")}"`);
    const holyDates = new Set(holyDatesFor(tokens, holy));
    if (tokens.some(isHolyToken) && !holyDates.size) warn('"fe" / "ve" need the holy days of the site (Eventos > Festivos): nothing published for them');

    const start = dates[0];
    if (!start && (has("monthly") || has("yearly"))) warn('"monthly" / "yearly" need a date');
    if (!start && has("biweekly") && !weekdays.length) warn('"biweekly" without a weekday or a date: left out');
    else if (!start && has("biweekly")) warn('"biweekly" without a date: using the same weeks as the editor');
    if (weeks.length && !rules.length) warn("week of the month without a weekday");
    const anchor = start || EDITOR_EPOCH;
    const months = seasonMonths(tokens); // summer / winter: the rule only fires in those months

    for (let day = window.from; day <= window.to; day = addDays(day, 1)) {
      if (start && day < start) continue;
      const [y, m, d] = day.split("-").map(Number);
      const inSeason = !months || months.includes(m);
      const activeWeek = !has("biweekly") || Math.round((monday(day) - monday(anchor)) / (7 * DAY_MS)) % 2 === 0;
      const weekly = activeWeek && inSeason && matches({ y, m, d }, rules);
      // "biweekly" alone repeats on the weekday of its date
      const fortnight = has("biweekly") && start && !weekdays.length && activeWeek && inSeason && new Date(ms(day)).getUTCDay() === new Date(ms(anchor)).getUTCDay();
      // With "which weekday of the month" (week2, -1su), "monthly" only restates it.
      const monthly = has("monthly") && !rules.some((r) => r.n !== null) && start && inSeason && day.slice(8) === start.slice(8);
      const yearly = has("yearly") && start && day.slice(5) === start.slice(5);
      const holyDay = inSeason && holyDates.has(day);
      if (weekly || fortnight || monthly || yearly || holyDay) days.add(day);
    }
  }
  return [...days].filter((d) => d >= window.from && d <= window.to && !except.has(d)).sort();
}

const list = (values) => (values.length === 1 ? values[0] : values);
const weekday = (day) => new Date(ms(day)).getUTCDay();
const dayUrl = (i) => SCHEMA + DAY_NAMES[i];
const parts = (day) => {
  const [y, m, d] = day.split("-").map(Number);
  return { y, m, d };
};

/*
 * An atom is one recurrence with a single byDay value (or none):
 * { n, unit: "D"|"W"|"M"|"Y", byDay?, byMonthDay?: [], byMonth?: [], startDate?, endDate?, except: Set, holy?: Set }
 * A holy atom (byDay "fe" | "ve", unit "D") fires only on the days of its `holy` set: the site's holy days or their eves.
 * startDate is mandatory when n > 1: it fixes which weeks / months are the active ones.
 */
const period = (day, unit) => {
  const { y, m } = parts(day);
  if (unit === "D") return ms(day) / DAY_MS;
  if (unit === "W") return monday(day) / (7 * DAY_MS);
  return unit === "M" ? y * 12 + m : y;
};
const phase = (a, day) => (((Math.round(period(day, a.unit)) % a.n) + a.n) % a.n);

/** Does the atom's rule fire on this day? Exceptions are not considered. */
function fires(a, day) {
  if ((a.startDate && day < a.startDate) || (a.endDate && day > a.endDate)) return false;
  if (a.n > 1 && phase(a, day) !== phase(a, a.startDate)) return false;
  const date = parts(day);
  if (a.byMonth && !a.byMonth.includes(date.m)) return false;
  if (a.byMonthDay && !a.byMonthDay.includes(date.d)) return false;
  if (a.holy) return a.holy.has(day);
  if (!a.byDay) return true;
  if (a.byDay.startsWith(SCHEMA)) return a.byDay === dayUrl(weekday(day));
  return matches(date, buildRules([a.byDay]));
}

function firstFiring(a, from) {
  for (let i = 0, day = from; i < 1500; i++, day = addDays(day, 1)) if (fires(a, day)) return day;
  return null;
}

/**
 * One native event -> { atoms, dates, except }. `dates` are the single celebrations
 * that no atom covers. Rules a Schedule cannot express come back as dates only.
 */
export function nativeSeries(e, window, warn = () => {}, holy = EMPTY_HOLY) {
  const explicit = toArray(e.date).map(toDay).filter(Boolean).sort();
  const except = new Set(toArray(e.except).map(toDay).filter(Boolean));
  const tokens = toArray(e.rrule).join(",").toLowerCase().split(",").map((t) => t.trim()).filter((t) => t && t !== "never");
  const expanded = nativeDays(e, window, warn, holy); // also reports odd tokens
  const single = (days) => days.filter((d) => d >= window.from && !except.has(d));
  if (!tokens.length) return { atoms: [], dates: single(explicit), except };

  const has = (t) => tokens.includes(t);
  const weeks = tokens.filter(isWeekToken);
  const weekdays = tokens.filter((t) => WEEKDAY.test(t)).map((t) => t.toUpperCase());
  const rules = buildRules(weekdays, weeks);
  const start = explicit[0];
  // A season limits every rule to its months, except "yearly" (a feast keeps its own month).
  const months = seasonMonths(tokens);
  const season = seasonOf(tokens);

  if (has("biweekly") && rules.some((r) => r.n !== null)) {
    warn(`rule too complex for a schedule: dates listed up to ${window.to}`);
    return { atoms: [], dates: expanded, except };
  }

  const atoms = [];
  const push = (rule, from = start) => {
    const atom = { n: 1, except, ...(months && rule.unit !== "Y" ? { byMonth: months, season } : {}), ...rule };
    if (atom.n > 1) atom.startDate = from; // any active week fixes the phase
    const first = atom.n > 1 || start ? firstFiring(atom, from) : null;
    // every week / month: one shared start, so weekdays stay together in one schedule
    if (first) atom.startDate = atom.n > 1 ? first : start;
    atoms.push(atom);
  };

  if (has("biweekly")) {
    const anchor = start || EDITOR_EPOCH;
    const days = rules.length ? rules.map((r) => DAY_CODES.indexOf(r.day)) : start && !weekdays.length ? [weekday(start)] : [];
    // one schedule per weekday, each with its own first date: nothing to infer
    for (const i of days) {
      const sameWeek = addDays(anchor, ((i + 6) % 7) - ((weekday(anchor) + 6) % 7));
      push({ n: 2, unit: "W", byDay: dayUrl(i) }, sameWeek < anchor ? addDays(sameWeek, 14) : sameWeek);
    }
  } else {
    for (const r of rules) {
      if (r.n === null) push({ unit: "W", byDay: dayUrl(DAY_CODES.indexOf(r.day)) });
      else push({ unit: "M", byDay: `${r.n}${r.day}` });
    }
  }
  if (start && has("monthly") && !rules.some((r) => r.n !== null)) push({ unit: "M", byMonthDay: [parts(start).d] });
  if (start && has("yearly")) push({ unit: "Y", byMonth: [parts(start).m], byMonthDay: [parts(start).d] });
  // holy days and their eves: one atom each, firing on the dates of the site's list
  for (const t of tokens.filter(isHolyToken)) {
    const dates = new Set(holyDatesFor([t], holy));
    if (dates.size) push({ unit: "D", byDay: t, holy: dates });
  }

  return { atoms, dates: single(explicit).filter((d) => !atoms.some((a) => fires(a, d))), except };
}

function firstDay(recur, dtstart, when, atom) {
  const iterator = recur.iterator(dtstart);
  let next;
  for (let i = 0; i < 1000 && (next = iterator.next()); i++) {
    const { day } = when(next);
    if (fires(atom, day)) return day;
  }
  return null;
}

/** RRULE -> atoms without dates, or null when a Schedule cannot express it. */
function rruleAtoms(recur, start) {
  const by = Object.fromEntries(Object.entries(recur.parts).filter(([, v]) => v?.length));
  const only = (...allowed) => Object.keys(by).every((k) => allowed.includes(k));
  const n = recur.interval || 1;
  const days = (by.BYDAY ?? []).map(String);
  const plain = days.every((d) => /^(MO|TU|WE|TH|FR|SA|SU)$/.test(d));
  const ordinal = days.length > 0 && days.every((d) => /^[+-]?[1-5](MO|TU|WE|TH|FR|SA|SU)$/.test(d));
  const url = (code) => dayUrl(DAY_CODES.indexOf(code));
  const monthDays = by.BYMONTHDAY?.map(Number) ?? [parts(start).d];
  const validDays = monthDays.every((d) => d > 0);
  const ordinals = (unit, extra) => days.map((d) => ({ n, unit, byDay: d.replace("+", ""), ...extra }));

  if (recur.freq === "DAILY") {
    if (only()) return [{ n, unit: "D" }];
    if (only("BYDAY") && plain && n === 1) return days.map((d) => ({ n, unit: "W", byDay: url(d) }));
  }
  if (recur.freq === "WEEKLY" && only("BYDAY") && plain) {
    return (days.length ? days : [DAY_CODES[weekday(start)]]).map((d) => ({ n, unit: "W", byDay: url(d) }));
  }
  if (recur.freq === "MONTHLY") {
    if (only("BYDAY") && ordinal) return ordinals("M");
    if (only("BYDAY", "BYSETPOS") && days.length === 1 && plain && by.BYSETPOS?.length === 1 && Math.abs(by.BYSETPOS[0]) <= 5) {
      return [{ n, unit: "M", byDay: `${by.BYSETPOS[0]}${days[0]}` }];
    }
    if (only("BYMONTHDAY") && validDays) return [{ n, unit: "M", byMonthDay: monthDays }];
  }
  if (recur.freq === "YEARLY") {
    const byMonth = by.BYMONTH?.map(Number);
    if (byMonth && only("BYMONTH", "BYDAY") && ordinal) return ordinals("Y", { byMonth });
    if (only("BYMONTH", "BYMONTHDAY") && validDays && (byMonth || !by.BYMONTHDAY)) {
      return [{ n, unit: "Y", byMonth: byMonth ?? [parts(start).m], byMonthDay: monthDays }];
    }
  }
  return null;
}

/**
 * One ICS feed -> [{ vevent, atoms, time, dates: [{ day, time }] }], with cancelled and
 * moved instances turned into exceptions and single celebrations.
 */
export function icsSeries(text, window, warn = () => {}) {
  const comp = new ICAL.Component(ICAL.parse(text));
  for (const zone of comp.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(zone);
  const local = (t) => ({ day: `${t.year}-${pad(t.month)}-${pad(t.day)}`, time: t.isDate ? null : `${pad(t.hour)}:${pad(t.minute)}` });
  const when = (t) => {
    if (t.isDate || t.zone?.tzid === "floating") return local(t);
    const js = t.toJSDate();
    return { day: madridDay(js), time: madridTime(js) };
  };
  const cancelled = (v) => String(v.getFirstPropertyValue("status") ?? "").toUpperCase() === "CANCELLED";
  const all = comp.getAllSubcomponents("vevent").filter((v) => v.hasProperty("dtstart"));
  const uidOf = (v) => v.getFirstPropertyValue("uid");

  const overrides = new Map(); // uid -> replaced days
  const broken = new Set();
  for (const v of all.filter((v) => v.hasProperty("recurrence-id"))) {
    if (v.getFirstProperty("recurrence-id").getParameter("range")) broken.add(uidOf(v));
    if (!overrides.has(uidOf(v))) overrides.set(uidOf(v), new Set());
    overrides.get(uidOf(v)).add(when(v.getFirstPropertyValue("recurrence-id")).day);
  }

  const out = [];
  for (const vevent of all) {
    if (cancelled(vevent)) continue;
    const name = vevent.getFirstPropertyValue("summary") ?? "";
    if (broken.has(uidOf(vevent))) {
      warn(`"${name}" left out: "this and following" changes are not supported`);
      continue;
    }
    const dtstart = vevent.getFirstPropertyValue("dtstart");
    const override = vevent.hasProperty("recurrence-id");
    const rules = override ? [] : vevent.getAllProperties("rrule");
    const extra = override ? [] : vevent.getAllProperties("rdate").flatMap((p) => p.getValues()).filter((t) => t.year);
    const except = new Set(override ? [] : vevent.getAllProperties("exdate").flatMap((p) => p.getValues()).map((t) => when(t).day));
    if (!override) for (const day of overrides.get(uidOf(vevent)) ?? []) except.add(day);

    const series = { vevent, atoms: [], time: when(dtstart).time, dates: [] };
    const single = (t) => {
      const o = when(t);
      if (o.day >= window.from && (override || !except.has(o.day))) series.dates.push(o);
    };
    extra.forEach(single);
    out.push(series);
    if (!rules.length) {
      single(dtstart);
      continue;
    }

    const recur = rules[0].getFirstValue();
    const finite = Boolean(recur.count || recur.until);
    const foreign = !dtstart.isDate && !["floating", TZ].includes(dtstart.zone?.tzid);
    const occurrences = [];
    let shifted = false;
    let time = null;
    const horizon = addDays(window.from, CHECK_DAYS);
    let last = null;
    const iterator = recur.iterator(dtstart);
    let next;
    for (let i = 0; i < 100000 && (next = iterator.next()); i++) {
      const o = when(next);
      if (!finite && o.day > horizon) break;
      last = o.day;
      if (o.day < window.from || o.day > horizon) continue;
      occurrences.push(o);
      // A series kept in another time zone may move when its clocks change and ours don't.
      time ??= o.time;
      if (foreign && (o.day !== local(next).day || o.time !== time)) shifted = true;
    }
    if (finite && (!last || last < window.from)) continue; // the series is over

    const start = when(dtstart).day;
    let atoms = rules.length === 1 && !shifted ? rruleAtoms(recur, local(dtstart).day) : null;
    if (atoms) {
      atoms = atoms.map((a) => {
        const atom = { ...a, except, startDate: start };
        // With an interval, each weekday / ordinal gets its own first date, taken from
        // the calendar's own dates so that its week start (WKST) is honoured.
        if (atom.n > 1) atom.startDate = firstDay(recur, dtstart, when, { ...atom, n: 1, startDate: start }) ?? start;
        if (finite) atom.endDate = last;
        return atom;
      });
      // Safety net: the schedule must give exactly the dates the calendar gives.
      const real = new Set(occurrences.map((o) => o.day));
      for (let day = window.from; day <= horizon && atoms; day = addDays(day, 1)) {
        if (atoms.some((a) => fires(a, day)) !== real.has(day)) atoms = null;
      }
    }
    if (atoms) {
      series.atoms = atoms;
      if (foreign && occurrences[0]) series.time = occurrences[0].time;
    } else {
      warn(`"${name}": rule too complex for a schedule, dates listed up to ${window.to}`);
      series.dates.push(...occurrences.filter((o) => o.day <= window.to && !except.has(o.day)));
    }
  }
  return out;
}

const ruleKey = (a, time) => JSON.stringify([time, a.n, a.unit, a.byDay, a.byMonthDay, a.byMonth, a.season, a.n > 1 ? phase(a, a.startDate) : 0]);

/** Joins the same rule coming from two sources, then weekdays that share everything else. */
function toSchedules(entries, today, holyIris = {}) {
  const byRule = new Map();
  for (const entry of entries) {
    const key = ruleKey(entry.atom, entry.time);
    if (!byRule.has(key)) byRule.set(key, []);
    byRule.get(key).push(entry);
  }

  const merged = [];
  for (const same of byRule.values()) {
    same.sort((a, b) => (a.atom.startDate ?? "").localeCompare(b.atom.startDate ?? ""));
    const ranges = [];
    for (const { atom, time } of same) {
      const prev = ranges.at(-1);
      const touches = prev && (!prev.endDate || !atom.startDate || atom.startDate <= addDays(prev.endDate, 1));
      if (!touches) {
        ranges.push({ time, startDate: atom.startDate, endDate: atom.endDate, atoms: [atom] });
        continue;
      }
      prev.atoms.push(atom);
      if (!atom.startDate) prev.startDate = undefined;
      prev.endDate = prev.endDate && atom.endDate ? [prev.endDate, atom.endDate].sort()[1] : undefined;
    }
    for (const r of ranges) {
      // cancelled only if no source still has it on that day
      const except = [...new Set(r.atoms.flatMap((a) => [...a.except]))].filter(
        (day) => day >= today && r.atoms.some((a) => fires(a, day)) && !r.atoms.some((a) => fires(a, day) && !a.except.has(day))
      );
      merged.push({ rule: r.atoms[0], time: r.time, startDate: r.startDate, endDate: r.endDate, except });
    }
  }

  const grouped = new Map();
  for (const s of merged) {
    const { n, unit, byDay, byMonthDay, byMonth } = s.rule;
    const key = JSON.stringify([s.time, n, unit, byMonthDay, byMonth, s.rule.season, s.startDate, s.endDate, byDay?.startsWith(SCHEMA), n > 1 && byDay]);
    const g = grouped.get(byDay ? key : ruleKey(s.rule, s.time));
    if (g) {
      g.days.push(byDay);
      g.except.push(...s.except);
    } else grouped.set(byDay ? key : ruleKey(s.rule, s.time), { ...s, days: byDay ? [byDay] : [], except: [...s.except] });
  }

  const order = (d) => (d.startsWith(SCHEMA) ? (DAY_NAMES.indexOf(d.slice(SCHEMA.length)) + 6) % 7 : d);
  return [...grouped.values()]
    .map(({ rule, time, startDate, endDate, days, except }) => ({
      "@type": "Schedule",
      name: rule.season ? SEASON_NAMES[rule.season] : undefined,
      identifier: rule.season ? { "@type": "PropertyValue", propertyID: "season", value: rule.season } : undefined,
      repeatFrequency: `P${rule.n}${rule.unit}`,
      byDay: days.length ? list(days.sort((a, b) => cmp(order(a), order(b))).map((d) => holyIris[d] ?? d)) : undefined,
      byMonthDay: rule.byMonthDay ? list(rule.byMonthDay) : undefined,
      byMonth: rule.byMonth ? list(rule.byMonth) : undefined,
      startDate,
      endDate,
      startTime: `${time}:00`,
      scheduleTimezone: TZ,
      exceptDate: except.length ? [...new Set(except)].sort() : undefined,
    }))
    .sort((a, b) => cmp(a.startTime, b.startTime) || cmp(JSON.stringify(a), JSON.stringify(b)));
}

/**
 * -> { feed, warnings }. `feed` is null when there is nothing to publish.
 * `sources`: [{ text, type?, inferType? }] raw ICS feeds.
 * `previous`: the feed published last time. When nothing changed since, its dateModified is kept.
 */
export function buildEventsFeed({ config = {}, sources = [], now = new Date(), days = FEED_DAYS, previous = null } = {}) {
  const base = String(config.dev?.siteurl || "").replace(/\/$/, "");
  const warnings = new Set();
  if (!base) return { feed: null, warnings: ["no dev.siteurl: ids would not be absolute"] };

  const today = madridDay(now);
  const window = { from: today, to: addDays(today, days) };
  const feedUrl = `${base}/${FEED_FILE}`;
  const siteName = config.info?.title || config.title;
  const country = config.country_code || "ES";
  // Same @id as the Organization in the pages' own JSON-LD (seo.js), so both graphs point at one entity.
  const org = siteName ? { "@type": "Organization", "@id": `${base}/#organization`, name: siteName, url: `${base}/` } : null;
  const defaults = buildDefaultMap(config);
  const holy = holyDays(config);
  const places = new Map();
  const groups = new Map(); // one per type + place + name + notes + language

  const typeTitles = buildTypeTitles(config);
  const listed = new Set((config.info?.places ?? []).filter((p) => p?.name));
  const placeIds = new Map(); // listed place (object) or "free:<name>" -> @id
  // Every listed place is a CatholicChurch (a parish church, chapel or shrine: all of them are).
  // Only a free-text location, which is not on the listing, stays a plain Place.
  const placeRef = (place) => {
    const key = listed.has(place) ? place : `free:${place.name}`;
    if (!placeIds.has(key)) {
      // The @id stays on the short name, so published ids do not change. The published name is the full one.
      let id = `${feedUrl}#place-${slugify(place.name) || encodeURIComponent(place.name)}`;
      // Two places whose names make the same slug ("San Pedro", "San  Pedro!") are still two places.
      if (places.has(id)) id += `-${crypto.createHash("sha1").update(String(place.id ?? place.name)).digest("hex").slice(0, 6)}`;
      placeIds.set(key, id);
      const fullName = String(place.fullName || "").trim() || place.name;
      const geo = parseGeo(place.geo);
      // the same link the editor opens for this place, else the coordinates
      const hasMap = place.googlePlaceId
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullName)}&query_place_id=${encodeURIComponent(place.googlePlaceId)}`
        : geo
          ? `https://www.google.com/maps/search/?api=1&query=${geo.latitude},${geo.longitude}`
          : undefined;
      places.set(id, {
        "@type": listed.has(place) ? "CatholicChurch" : "Place",
        "@id": id,
        name: fullName,
        address: postalAddress(place.address, country),
        geo: geo ? { "@type": "GeoCoordinates", ...geo } : undefined,
        hasMap,
        identifier: place.googlePlaceId ? { "@type": "PropertyValue", propertyID: "googlePlaceId", value: String(place.googlePlaceId) } : undefined,
      });
    }
    return placeIds.get(key);
  };
  // Every listed place is published, in the order of the list (which settles clashing ids),
  // also when it has no celebration: "nothing is celebrated here" is information too.
  for (const place of listed) placeRef(place);

  // A location that is not in the list of places (free text, or the id of a deleted place) has no address or coordinates.
  const unlisted = (place, where) => {
    if (!listed.has(place)) warnings.add(`${where}: location "${place.name}" is not a listed place, published without address or coordinates`);
    return place;
  };

  const clockOf = (time) => {
    const t = parseTime(time);
    return t ? `${pad(t.h)}:${pad(t.mi)}` : null;
  };

  // atoms: recurrences at `time`; dates: single celebrations [{ day, time }]
  const add = ({ type, name, atoms, time, dates, place, notes, language }) => {
    if (!atoms.length && !dates.length) return;
    if (!place?.name) return warnings.add(`"${name}" (${type}) left out: no location`);
    const noTime = (value) => warnings.add(`"${name}" (${type}) left out: no valid time ("${value ?? ""}")`);
    const location = placeRef(place);
    const lang = languageCode(language);
    if (language && !lang) warnings.add(`"${name}" (${type}): language "${language}" is not a known language, left unspecified`);
    const extra = notes || lang ? `-${crypto.createHash("sha1").update(JSON.stringify([notes, lang])).digest("hex").slice(0, 8)}` : "";
    const id = `${feedUrl}#${type}-${location.split("#place-")[1]}-${slugify(name) || encodeURIComponent(name)}${extra}`;
    if (!groups.has(id)) {
      const event = {
        "@type": "Event",
        "@id": id,
        additionalType: TYPE_URIS[type],
        name,
        location: { "@id": location },
        description: notes || undefined,
        inLanguage: lang,
        eventStatus: SCHEMA + "EventScheduled",
        organizer: org ? { "@id": org["@id"] } : undefined,
      };
      groups.set(id, { event, recurring: [], single: new Map() });
    }
    const group = groups.get(id);
    if (atoms.length) {
      const clock = clockOf(time);
      if (!clock) noTime(time);
      else group.recurring.push(...atoms.map((atom) => ({ atom, time: clock })));
    }
    for (const d of dates) {
      const clock = clockOf(d.time);
      if (!clock) noTime(d.time);
      else group.single.set(`${d.day}T${clock}`, { day: d.day, clock });
    }
  };

  for (const evt of config.calendar?.events?.list ?? []) {
    if (!evt || typeof evt !== "object") continue;
    const type = String(evt.type || "").toLowerCase().trim();
    if (!FEED_TYPES.includes(type)) continue;
    const e = mergeDefaults(evt, defaults[type]);
    const name = e.title || e.summary || defaults[type]?.name || typeTitles[type] || type;
    const { atoms, dates } = nativeSeries(e, window, (w) => warnings.add(`"${name}" (${type}): ${w}`), holy);
    const times = toArray(e.times).join("||").split("||").filter(Boolean);
    const locations = toArray(e.location).filter(Boolean);
    for (const time of times.length ? times : [null]) {
      for (const location of locations.length ? locations : [null]) {
        add({ type, name, atoms, time, dates: dates.map((day) => ({ day, time })), place: location && unlisted(findPlaceByName(location, config) || findPlace(location, config), `"${name}" (${type})`), notes: toArray(e.notes || e.description)[0], language: e.language });
      }
    }
  }

  for (const source of sources) {
    for (const { vevent, atoms, time, dates } of icsSeries(source.text, window, (w) => warnings.add(w))) {
      const summary = String(vevent.getFirstPropertyValue("summary") ?? "");
      const description = String(vevent.getFirstPropertyValue("description") ?? "");
      // Same rule as the website (icsToEvents) for calendars not attached to a type.
      const type = source.type || (source.inferType && Object.keys(defaults).find((k) => `${summary} ${description}`.toLowerCase().includes(k)));
      if (!FEED_TYPES.includes(type)) continue;
      const d = defaults[type] || {};
      const raw = String(vevent.getFirstPropertyValue("location") ?? "").split(",")[0].trim();
      const fallback = toArray(d.location)[0];
      const place = findPlaceByName(raw, config) || (raw ? unlisted({ name: raw }, `"${summary}" (${type})`) : fallback ? findPlace(fallback, config) : null);
      const name = summary.split(/\s[-–—]\s/)[0].trim() || d.name || typeTitles[type] || type;
      add({ type, name, atoms, time, dates, place, notes: description || toArray(d.notes || d.description)[0], language: d.language });
    }
  }

  const events = [];
  const holyIris = Object.fromEntries(Object.entries(HOLY_NODES).map(([token, node]) => [token, `${feedUrl}#${node.id}`]));
  const holyIriSet = new Set(Object.values(holyIris));
  const isHolySchedule = (s) => [s.byDay].flat().some((d) => holyIriSet.has(d));
  const usedHoly = new Set();
  const datedId = (event, day, clock) => `${event["@id"]}-${day.replaceAll("-", "")}T${clock.replace(":", "")}`;
  for (const { event, recurring, single } of groups.values()) {
    const schedules = toSchedules(recurring, today, holyIris);
    const holySchedules = schedules.filter(isHolySchedule);
    const regular = schedules.filter((s) => !isHolySchedule(s));
    holySchedules.forEach((s) => [s.byDay].flat().forEach((d) => usedHoly.add(d)));
    if (schedules.length) {
      events.push({ ...event, eventSchedule: regular.length ? list(regular) : undefined, [HOLY_SCHEDULE]: holySchedules.length ? list(holySchedules) : undefined });
    }
    for (const { day, clock } of single.values()) {
      // already said by a schedule?
      if (recurring.some((r) => r.time === clock && fires(r.atom, day) && !r.atom.except.has(day))) continue;
      events.push({ ...event, "@id": datedId(event, day, clock), startDate: toIsoWithOffset(day, clock) });
    }
    // The holy-day schedules again, date by date, for readers that only know dated events. `superEvent` is the
    // event that carries the schedule: a reader that expands the schedule skips these. A day that a weekly schedule
    // of the same event already has at that time is one celebration, and stays with that schedule.
    const copies = new Map();
    for (const { atom, time } of recurring) {
      if (!atom.holy) continue;
      for (let day = window.from; day <= window.to; day = addDays(day, 1)) {
        if (!fires(atom, day) || atom.except.has(day)) continue;
        if (recurring.some((r) => !r.atom.holy && r.time === time && fires(r.atom, day) && !r.atom.except.has(day))) continue;
        copies.set(datedId(event, day, time), { ...event, "@id": datedId(event, day, time), startDate: toIsoWithOffset(day, time), superEvent: { "@id": event["@id"] } });
      }
    }
    events.push(...copies.values());
  }
  // With no celebration at all, the places alone are still published (they are the listing), unless nothing
  // was ever set up or something was left out: then "nothing is celebrated" would not be true.
  const configured = (config.calendar?.events?.list ?? []).length > 0 || sources.length > 0;
  const leftOut = [...warnings].some((w) => w.includes("left out"));
  if (!events.length && !(places.size && configured && !leftOut)) return { feed: null, warnings: [...warnings] };

  events.sort((a, b) => cmp(a["@id"], b["@id"]));
  // The HolyDay nodes say what the byDay value means and carry its dates (only the ones still to come).
  const holyNodes = Object.entries(HOLY_NODES)
    .filter(([token]) => usedHoly.has(holyIris[token]))
    .map(([token, node]) => ({
      "@type": "DayOfWeek",
      "@id": holyIris[token],
      name: node.name,
      description: node.description,
      date: (token === HOLY_DAY ? holy.days : holy.eves).filter((d) => d >= today),
    }));
  const feed = {
    "@context": usedHoly.size ? ["https://schema.org", HOLY_CONTEXT] : "https://schema.org",
    "@graph": [
      {
        "@type": "DataFeed",
        "@id": feedUrl,
        url: feedUrl,
        name: siteName,
        publisher: org ? { "@id": org["@id"] } : undefined,
        // the period the single (dated) events cover; schedules have no end unless they say so
        temporalCoverage: `${window.from}/${window.to}`,
        dateModified: now.toISOString(),
        dataFeedElement: [...places.keys(), ...events.map((e) => e["@id"])].map((id) => ({ "@id": id })),
      },
      ...(org ? [org] : []),
      ...places.values(),
      ...holyNodes,
      ...events,
    ],
  };
  const out = JSON.parse(JSON.stringify(feed));
  // dateModified is the last time the content changed, not the last build: unchanged content keeps the old stamp.
  try {
    const before = feedNode(previous);
    if (before?.dateModified && content(previous) === content(out)) feedNode(out).dateModified = before.dateModified;
  } catch {}
  return { feed: out, warnings: [...warnings] };
}
