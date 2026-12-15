// Event page planning: decides which event-types / events get their own page and
// which cards the `eventCards` block shows. Pure and browser-safe (no fs / node
// imports), so the build adapter (createFiles.js) and the live preview share it.
//
// What gets a page is authored with two switches:
//   group: `event-types.list[].createPage` -> ONE page for the type, listing its events
//   event: `createPage` on an event (or in the type's `defaults`, i.e. every event of
//          the type) -> a page for that event; an event can opt out with `false`
//
// Backward compatibility (read, never written, by the build):
//   - `event-types.list[].pageMode` ("none" | "type" | "event"), the old three-way
//     select. When present it wins (the editor removes it when it migrates a site):
//     "type" = group page, "event" = a page for each event of the type.
//   - a type listed in the legacy `pages.pageperevent` array resolves to "event".
// `pageMode` and `pages.pageperevent` will be dropped in the future.
import { slugify, applyComplexFilter } from "./utils.js";

export const PAGE_MODES = ["none", "type", "event"];

const asArray = (v) => (Array.isArray(v) ? v : typeof v === "string" && v ? [v] : []);
const first = (v) => asArray(v).find((x) => typeof x === "string" && x.trim()) ?? "";
const norm = (v) => String(v ?? "").toLowerCase().trim();

// Opt-in filter term: keeps only events whose start date is at most this many months
// away. It is NOT applied unless the section's filter asks for it, with the term
// `withinHorizon` (any case): in a calendar `filter` string next to the usual operators
// ("mass&withinHorizon", "!withinHorizon"), or as an entry of an eventCards `eventsToShow`.
export const EVENT_HORIZON_MONTHS = 1;
export const HORIZON_TERM = "withinhorizon";

// True when the event starts inside the window: it has no date (purely recurring events
// always qualify), or its earliest date is on or before today + `months`. Dates are the
// ISO strings built by calendar-core / calendar.js; unparsable dates are ignored.
// `now` is injectable for tests.
export function withinHorizon(event, now = new Date(), months = EVENT_HORIZON_MONTHS) {
  const times = asArray(event?.dates)
    .map((d) => new Date(d).getTime())
    .filter((t) => !isNaN(t));
  if (!times.length) return true;
  const limit = new Date(now);
  limit.setHours(0, 0, 0, 0);
  limit.setMonth(limit.getMonth() + months);
  return Math.min(...times) <= limit.getTime();
}

// True when the filter has a positive `withinHorizon` term (not `!withinHorizon`) in some
// alternative. A calendar section then collapses what is beyond the horizon instead of dropping
// it (Calendar.vue offers a "show more" button); see applyEventFilter's `soft` option.
export function softHorizon(filter) {
  if (!filter || !String(filter).toLowerCase().includes(HORIZON_TERM)) return false;
  return String(filter)
    .toLowerCase()
    .split("|")
    .some((orPart) => orPart.split("&").some((term) => term.trim() === HORIZON_TERM));
}

// applyComplexFilter plus the `withinHorizon` term (same | & ! syntax, so it can be
// negated or combined). Filters without the term go straight to applyComplexFilter,
// so their behaviour is exactly the same as before.
// `soft`: a positive term keeps every event (the caller collapses the far ones itself);
// a negated term (`!withinHorizon`, only the far events) still filters.
export function applyEventFilter(obj, filter, now = new Date(), { soft = false } = {}) {
  if (!filter || !String(filter).toLowerCase().includes(HORIZON_TERM)) return applyComplexFilter(obj, filter);
  return String(filter)
    .toLowerCase()
    .split("|")
    .some((orPart) =>
      orPart.split("&").every((term) => {
        const t = term.trim();
        const negated = t.startsWith("!");
        if ((negated ? t.slice(1).trim() : t) !== HORIZON_TERM) return applyComplexFilter(obj, t);
        if (soft && !negated) return true;
        return withinHorizon(obj, now) !== negated;
      }),
    );
}

const WHEN_TERMS = { single: "!dates:empty&byday:empty", recurring: "!byday:empty" };

// The filter of a calendar / overview section: the editor's `eventsToShow` (event type
// ids), `excludeSelected` ("all but these"), `when` ("single" | "recurring") and
// `nextMonth`, ANDed with the free-text `filter` when there is one. Without any of the
// new fields it is exactly `filter`.
export function sectionFilter(section = {}) {
  const asked = asArray(section.eventsToShow).filter(Boolean);
  const terms = asked.filter((t) => norm(t) !== HORIZON_TERM).map((t) => `"type":"${norm(t)}"`);
  const horizon = section.nextMonth === true || asked.length > terms.length;
  const extra = [WHEN_TERMS[section.when], horizon ? HORIZON_TERM : ""].filter(Boolean);
  if (!terms.length && !extra.length) return section.filter;

  const types = !terms.length ? [""] : section.excludeSelected ? [terms.map((t) => "!" + t).join("&")] : terms;
  const base = section.filter ? String(section.filter).split("|") : [""];
  return base.flatMap((b) => types.map((t) => [b, t, ...extra].filter(Boolean).join("&"))).join("|");
}

// Lowercased type id, the same key calendar-core uses for `event.type`.
export const typeKey = (type) => norm(type?.id);

export function eventTypesOf(config) {
  const list = config?.["event-types"]?.list;
  return (Array.isArray(list) ? list : []).filter((t) => t && typeof t === "object" && typeKey(t));
}

export function typeTitle(type) {
  return type?.label || type?.defaults?.title || type?.defaults?.name || type?.id || "";
}

// True when the type carries an explicit (valid) pageMode, i.e. it was authored
// with the new option instead of inferred from the legacy pageperevent list.
export const hasExplicitPageMode = (type) => PAGE_MODES.includes(type?.pageMode);

export function resolvePageMode(type, pageperevent = []) {
  if (hasExplicitPageMode(type)) return type.pageMode;
  if (type?.createPage === true) return "type";
  const legacy = new Set(asArray(pageperevent).map(norm));
  return legacy.has(typeKey(type)) ? "event" : "none";
}

// Slug of a per-event page: the slugified title, nothing else (no date, no recurrence).
// Two distinct events must not share a title: when they do, it is the editor's job to
// tell them apart in the title itself (e.g. "Catequesis 2026-27"). planEventPages warns
// about a clash and keeps the first page.
export const eventPageSlug = (ev) => slugify(ev?.title ?? "");

// Event cards and calendar lines point at generated pages with a language-neutral key
// (the "/<slug>/" link made by the plan). `links` maps that key to the link of one
// language (without the language prefix: the components add it). Returns a copy of the
// page data; the shared events are never mutated.
export function localizeEventLinks(data, links) {
  if (!data || !links?.size) return data;
  const fix = (events) => (Array.isArray(events) ? events.map((ev) => (ev && links.has(ev.link) ? { ...ev, link: links.get(ev.link) } : ev)) : events);
  const out = { ...data };
  if (data.events) out.events = fix(data.events);
  // `events` (calendar, cards) and `items` (group overview) both carry links
  if (Array.isArray(data.sections)) out.sections = data.sections.map((s) => (s && Array.isArray(s.events) ? { ...s, events: fix(s.events) } : s && Array.isArray(s.items) && s._block === "overview" ? { ...s, items: fix(s.items) } : s));
  return out;
}

function findPlace(config, id) {
  if (!id) return undefined;
  return (config?.info?.places ?? []).find((p) => p && p.id === id);
}

// Placeholder data for a type page's template, mirroring what per-event pages get.
export function typePageData(config, type) {
  const d = type.defaults ?? {};
  const text = first(d.notes) || first(d.description);
  const place = findPlace(config, first(d.location));
  return { ...(place ?? {}), ...d, html: text, description: text, title: typeTitle(type), type: typeKey(type) };
}

// Plan every generated event page. No side effects: the caller writes pages and
// sets `ev.link`.
//   modes       Map typeKey -> "none" | "type" | "event"
//   typePages   [{ type, key, title, slug, data }]  (data feeds substitute())
//   typeLinks   Map typeKey -> "/slug/" for the types that got a page
//   eventPages  [{ ev, slug }]                       (per-event pages)
//   eventLinks  Map event -> "/slug/"
// `takenSlugs` are the slugs of already-authored pages: those always win over a
// generated page, and a type page wins over an event page. A page whose slug is
// taken (or empty) is skipped with a warning.
export function planEventPages({ config, calendar = [], takenSlugs = new Set() } = {}) {
  const legacy = asArray(config?.pages?.pageperevent).map(norm).filter(Boolean);
  const types = eventTypesOf(config);

  const modes = new Map(types.map((t) => [typeKey(t), resolvePageMode(t, legacy)]));
  // Legacy ids that match no defined type keep working (events can carry any type).
  for (const id of legacy) if (!modes.has(id)) modes.set(id, "event");

  const taken = new Set(takenSlugs);
  const typePages = [];
  const typeLinks = new Map();
  for (const type of types) {
    const key = typeKey(type);
    if (modes.get(key) !== "type") continue;
    const title = typeTitle(type);
    const slug = slugify(title);
    if (!slug || taken.has(slug)) {
      console.warn(`event pages: no page for event type "${title}" (slug "${slug}" is already taken)`);
      continue;
    }
    taken.add(slug);
    typePages.push({ type, key, title, slug, data: typePageData(config, type) });
    typeLinks.set(key, "/" + slug + "/");
  }

  const eventPages = [];
  const eventLinks = new Map();
  for (const ev of calendar) {
    if (!ev) continue;
    // A page for this event: its own switch (which also carries the type's default),
    // else the legacy "event" mode of its type.
    const wanted = typeof ev.createPage === "boolean" ? ev.createPage : modes.get(norm(ev.type)) === "event";
    if (!wanted) continue;
    const slug = eventPageSlug(ev);
    if (!slug || taken.has(slug)) {
      console.warn(`event pages: no page for event "${ev.title}" (slug "${slug}" is already taken; events need different names)`);
      continue;
    }
    taken.add(slug);
    eventPages.push({ ev, slug });
    eventLinks.set(ev, "/" + slug + "/");
  }

  return { modes, typePages, typeLinks, eventPages, eventLinks };
}

// A card-shaped stand-in for a whole type, so EventCards.vue can render it.
function typeCard(type, link) {
  const d = type.defaults ?? {};
  return {
    type: typeKey(type),
    title: typeTitle(type),
    images: asArray(d.images),
    locations: [],
    byday: [],
    byweek: [],
    dates: [],
    times: [],
    notes: [],
    link,
    typeCard: true,
  };
}

// Cards for an `eventCards` block.
//  1. Exactly as before: one card per event matching `eventsToShow` (every event
//     when nothing is selected).
//  2. When types are selected, the rest follow their pages: a type with a group
//     page adds ONE card for the type, and each of its events that has its own page
//     adds a card, both only when the page actually exists. Types whose mode is
//     merely inferred from the legacy pageperevent list are not added, so existing
//     sites render exactly as they did.
// The horizon is opt-in: only when `eventsToShow` contains the `withinHorizon` entry are
// events starting more than EVENT_HORIZON_MONTHS away left out (of both parts). That
// entry is a modifier, not a type: it narrows the selected types (or every event when no
// type is selected). Type cards carry no dates and are always kept.
// Only cards that lead to a page are returned (an event with its own page, or one whose
// type has a group page), unless `showWithoutPage` is true.
export function eventCardsFor({ eventsToShow, excludeSelected, when, nextMonth, showWithoutPage, calendar = [], config, plan, now = new Date() } = {}) {
  const p = plan ?? planEventPages({ config, calendar });
  const hasPage = (ev) => !!ev?.link || p.eventLinks.has(ev) || p.typeLinks.has(norm(ev?.type));
  const onlyWithPage = (cards) => (showWithoutPage ? cards : cards.filter(hasPage));
  const asked = asArray(eventsToShow);
  const horizon = nextMonth === true || asked.some((t) => norm(t) === HORIZON_TERM);
  const selected = asked.filter((t) => norm(t) !== HORIZON_TERM);
  const inWindow = (ev) => (!horizon || withinHorizon(ev, now)) && applyComplexFilter(ev, WHEN_TERMS[when]);
  // "All but these": every other event, and nothing of the excluded types.
  if (excludeSelected && selected.length) {
    const excluded = new Set(selected.map(norm));
    return onlyWithPage(calendar.filter((ev) => !excluded.has(norm(ev?.type)) && inWindow(ev)));
  }
  const legacy = calendar.filter((obj) => applyEventFilter(obj, selected.join("|") || "", now) && inWindow(obj));
  if (!selected.length) return onlyWithPage(legacy);

  const chosen = new Set(selected.map(norm));
  const seen = new Set(legacy);
  const cards = [...legacy];
  for (const type of eventTypesOf(config)) {
    const key = typeKey(type);
    if (chosen.has(key) || !(hasExplicitPageMode(type) || typeof type.createPage === "boolean")) continue;
    if (p.typeLinks.has(key)) cards.push(typeCard(type, p.typeLinks.get(key)));
    for (const ev of calendar) {
      if (seen.has(ev) || norm(ev?.type) !== key || !p.eventLinks.has(ev) || !inWindow(ev)) continue;
      seen.add(ev);
      cards.push({ ...ev, link: p.eventLinks.get(ev) });
    }
  }
  return onlyWithPage(cards);
}
