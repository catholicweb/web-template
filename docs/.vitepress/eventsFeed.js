// events.jsonld: every Mass, adoration and confession as one dated schema.org Event.
// The contract with consumers is docs/EVENTS_FEED.md. Pure module (no I/O).
//
// Dates are expanded here instead of publishing recurrence rules, so consumers have
// nothing to interpret. It reads the raw sources (config + ICS text) because the
// events built for the website lose "biweekly", "monthly", "yearly", vigils and the
// start date of a series.
import ICAL from "ical.js";
import { buildDefaultMap, mergeDefaults, findPlace, findPlaceByName, toArray } from "./calendar-core.js";
import { buildRules, matches, parseDate, parseTime } from "./ics.js";
import { toIsoWithOffset, parseGeo } from "./seo.js";
import { slugify, getCode } from "./utils.js";

export const FEED_FILE = "events.jsonld";
export const FEED_DAYS = 90;
export const FEED_TYPES = ["mass", "adoration", "confessions"];
export const TYPE_URI = "https://parroquia.app/ns/event-type#";

const TZ = "Europe/Madrid";
const DAY_MS = 86400000;
const EDITOR_EPOCH = "2020-01-06"; // the editor's anchor for "biweekly" without a date
const WEEKDAY = /^([+-]?\d)?(mo|tu|we|th|fr|sa|su)$/;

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
export function nativeDays(e, window, warn = () => {}) {
  const dates = toArray(e.date).map(toDay).filter(Boolean).sort();
  const tokens = toArray(e.rrule).join(",").toLowerCase().split(",").map((t) => t.trim()).filter((t) => t && t !== "never");
  const except = new Set(toArray(e.except).map(toDay));
  const days = new Set(dates);

  if (tokens.length) {
    const has = (t) => tokens.includes(t);
    const weeks = tokens.filter((t) => /^week[1-5]$/.test(t));
    // "ve" (vigil) is published on Saturdays. Eves of holy days are not known.
    const weekdays = tokens.filter((t) => WEEKDAY.test(t) || t === "ve").map((t) => (t === "ve" ? "SA" : t.toUpperCase()));
    const rules = buildRules(weekdays, weeks);
    const unknown = tokens.filter((t) => !WEEKDAY.test(t) && !/^(ve|week[1-5]|biweekly|monthly|yearly)$/.test(t));
    if (unknown.length) warn(`unknown recurrence "${unknown.join(", ")}"`);
    if (has("ve")) warn("vigil published on Saturdays only, not on the eves of holy days");

    const start = dates[0];
    if (!start && (has("monthly") || has("yearly"))) warn('"monthly" / "yearly" need a date');
    if (!start && has("biweekly")) warn('"biweekly" without a date: using the same weeks as the editor');
    if (weeks.length && !rules.length) warn("week of the month without a weekday");
    const anchor = start || EDITOR_EPOCH;

    for (let day = window.from; day <= window.to; day = addDays(day, 1)) {
      if (start && day < start) continue;
      const [y, m, d] = day.split("-").map(Number);
      const activeWeek = !has("biweekly") || Math.round((monday(day) - monday(anchor)) / (7 * DAY_MS)) % 2 === 0;
      const weekly = activeWeek && matches({ y, m, d }, rules);
      // "biweekly" alone repeats on the weekday of its date
      const fortnight = has("biweekly") && !weekdays.length && activeWeek && new Date(ms(day)).getUTCDay() === new Date(ms(anchor)).getUTCDay();
      const monthly = has("monthly") && start && day.slice(8) === start.slice(8);
      const yearly = has("yearly") && start && day.slice(5) === start.slice(5);
      if (weekly || fortnight || monthly || yearly) days.add(day);
    }
  }
  return [...days].filter((d) => d >= window.from && d <= window.to && !except.has(d)).sort();
}

/** Occurrences { day, time, vevent } of one ICS feed, with moved / cancelled instances applied. */
export function icsOccurrences(text, window) {
  const comp = new ICAL.Component(ICAL.parse(text));
  for (const zone of comp.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(zone);
  const when = (t) => {
    if (t.isDate) return { day: `${t.year}-${pad(t.month)}-${pad(t.day)}`, time: null };
    if (t.zone?.tzid === "floating") return { day: `${t.year}-${pad(t.month)}-${pad(t.day)}`, time: `${pad(t.hour)}:${pad(t.minute)}` };
    const js = t.toJSDate();
    return { day: madridDay(js), time: madridTime(js) };
  };
  const key = (uid, t) => `${uid}|${when(t).day}|${when(t).time}`;
  const all = comp.getAllSubcomponents("vevent").filter((v) => v.hasProperty("dtstart"));
  const replaced = new Set(all.filter((v) => v.hasProperty("recurrence-id")).map((v) => key(v.getFirstPropertyValue("uid"), v.getFirstPropertyValue("recurrence-id"))));

  const out = [];
  const add = (vevent, t) => {
    const o = when(t);
    if (o.day >= window.from && o.day <= window.to) out.push({ ...o, vevent });
  };
  for (const vevent of all) {
    if (String(vevent.getFirstPropertyValue("status") ?? "").toUpperCase() === "CANCELLED") continue;
    const event = new ICAL.Event(vevent, { exceptions: [] });
    if (vevent.hasProperty("recurrence-id") || !event.isRecurring()) {
      add(vevent, event.startDate);
      continue;
    }
    const uid = vevent.getFirstPropertyValue("uid");
    const iterator = event.iterator();
    let next;
    for (let i = 0; i < 100000 && (next = iterator.next()); i++) {
      if (when(next).day > window.to) break;
      if (!replaced.has(key(uid, next))) add(vevent, next);
    }
  }
  return out;
}

/**
 * -> { feed, warnings }. `feed` is null when there is nothing to publish.
 * `sources`: [{ text, type?, inferType? }] raw ICS feeds.
 */
export function buildEventsFeed({ config = {}, sources = [], now = new Date(), days = FEED_DAYS } = {}) {
  const base = String(config.dev?.siteurl || "").replace(/\/$/, "");
  const warnings = new Set();
  if (!base) return { feed: null, warnings: ["no dev.siteurl: ids would not be absolute"] };

  const today = madridDay(now);
  const window = { from: today, to: addDays(today, days) };
  const feedUrl = `${base}/${FEED_FILE}`;
  const defaults = buildDefaultMap(config);
  const places = new Map();
  const events = new Map();

  const placeRef = (place) => {
    const id = `${feedUrl}#place-${slugify(place.name) || encodeURIComponent(place.name)}`;
    if (!places.has(id)) {
      const geo = parseGeo(place.geo);
      places.set(id, {
        "@type": "Place",
        "@id": id,
        name: place.name,
        address: place.address || undefined,
        geo: geo ? { "@type": "GeoCoordinates", ...geo } : undefined,
      });
    }
    return id;
  };

  const add = ({ type, name, day, time, place, notes, language }) => {
    const t = parseTime(time);
    if (!t) return warnings.add(`"${name}" (${type}) left out: no valid time ("${time ?? ""}")`);
    if (!place?.name) return warnings.add(`"${name}" (${type}) left out: no location`);
    const location = placeRef(place);
    const clock = `${pad(t.h)}:${pad(t.mi)}`;
    const id = `${feedUrl}#${type}-${location.split("#place-")[1]}-${day.replaceAll("-", "")}T${clock.replace(":", "")}`;
    if (events.has(id)) return; // same service defined twice (e.g. editor and calendar)
    events.set(id, {
      "@type": "Event",
      "@id": id,
      additionalType: TYPE_URI + type,
      name,
      startDate: toIsoWithOffset(day, clock),
      location: { "@id": location },
      description: notes || undefined,
      inLanguage: typeof language === "string" && language ? getCode(language) : undefined,
      eventStatus: "https://schema.org/EventScheduled",
    });
  };

  for (const evt of config.calendar?.events?.list ?? []) {
    if (!evt || typeof evt !== "object") continue;
    const type = String(evt.type || "").toLowerCase().trim();
    if (!FEED_TYPES.includes(type)) continue;
    const e = mergeDefaults(evt, defaults[type]);
    const name = e.title || e.summary || defaults[type]?.name || type;
    const found = nativeDays(e, window, (w) => warnings.add(`"${name}" (${type}): ${w}`));
    const times = toArray(e.times).join("||").split("||").filter(Boolean);
    const locations = toArray(e.location).filter(Boolean);
    for (const day of found) {
      for (const time of times.length ? times : [null]) {
        for (const location of locations.length ? locations : [null]) {
          add({ type, name, day, time, place: location && (findPlaceByName(location, config) || findPlace(location, config)), notes: toArray(e.notes || e.description)[0], language: e.language });
        }
      }
    }
  }

  for (const source of sources) {
    for (const { day, time, vevent } of icsOccurrences(source.text, window)) {
      const summary = String(vevent.getFirstPropertyValue("summary") ?? "");
      const description = String(vevent.getFirstPropertyValue("description") ?? "");
      // Same rule as the website (icsToEvents) for calendars not attached to a type.
      const type = source.type || (source.inferType && Object.keys(defaults).find((k) => `${summary} ${description}`.toLowerCase().includes(k)));
      if (!FEED_TYPES.includes(type)) continue;
      const d = defaults[type] || {};
      const raw = String(vevent.getFirstPropertyValue("location") ?? "").split(",")[0].trim();
      const fallback = toArray(d.location)[0];
      const place = findPlaceByName(raw, config) || (raw ? { name: raw } : fallback ? findPlace(fallback, config) : null);
      const name = summary.split(/\s[-–—]\s/)[0].trim() || d.name || type;
      add({ type, name, day, time, place, notes: description || toArray(d.notes || d.description)[0], language: d.language });
    }
  }

  if (!events.size) return { feed: null, warnings: [...warnings] };

  const sorted = [...events.values()].sort((a, b) => Date.parse(a.startDate) - Date.parse(b.startDate) || a["@id"].localeCompare(b["@id"]));
  const feed = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "DataFeed",
        "@id": feedUrl,
        url: feedUrl,
        name: config.info?.title || config.title,
        dateModified: now.toISOString(),
        temporalCoverage: `${window.from}/${window.to}`,
      },
      ...places.values(),
      ...sorted,
    ],
  };
  return { feed: JSON.parse(JSON.stringify(feed)), warnings: [...warnings] };
}
