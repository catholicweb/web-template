// Live preview: turns what the editor is editing into the page the build would make.
// Browser-safe (bundled into Layout.vue on demand).
import { buildEvents, sortEvents } from "./calendar-core.js";
import { typeKey, typeTitle, typePageData } from "./eventPages.js";
import { placeContent, typeContent, eventContent } from "./generatedPages.js";
import { slugify } from "./utils.js";

// The editor's unsaved config over the published one, keeping what only fetch.js knows
// (media base, languages matching the published dictionary).
export function previewConfig(published = {}, edited = {}) {
  return {
    ...published,
    ...edited,
    _media: published._media ?? edited._media,
    languages: published.languages ?? edited.languages,
    info: { ...published.info, ...edited.info },
    theme: edited.theme ?? published.theme,
  };
}

const eventKey = (ev) => JSON.stringify([ev.type, ev.title, ev.times, ev.byday, ev.locations]);

// Native events rebuilt from the unsaved config, plus the published imported (ICS) ones.
export function previewCalendar(config, published = []) {
  const links = new Map(published.filter((ev) => ev.id && ev.link).map((ev) => [ev.id, ev.link]));
  const native = buildEvents(config).map((ev) => (links.has(ev.id) ? { ...ev, link: links.get(ev.id) } : ev));
  const known = new Set(native.map(eventKey));
  const imported = published.filter((ev) => !ev.id && !known.has(eventKey(ev)));
  return sortEvents([...native, ...imported]);
}

// One event as the build sees it (type defaults merged), even if it is already past.
function builtEvent(config, raw) {
  return buildEvents({ ...config, calendar: { events: { list: [raw] } } }, new Date(0))[0];
}

// `source.kind`: "place" | "type" | "type-defaults" | "event" | "page" (or absent).
export function previewPageFor(source, item, ctx) {
  const { config, THEME } = ctx;
  let content;
  if (source?.kind === "place" && item.name) {
    content = placeContent(item, THEME);
  } else if (source?.kind === "type" && typeKey(item)) {
    content = typeContent({ type: item, key: typeKey(item), title: typeTitle(item), data: typePageData(config, item) }, THEME);
  } else if (source?.kind === "event" || source?.kind === "type-defaults") {
    // Defaults have no page of their own: show a sample event of the group.
    const type = config["event-types"]?.list?.find((t) => t.id === source.typeId);
    const raw = source.kind === "event" ? item : { type: source.typeId, title: typeTitle(type) };
    const ev = builtEvent(config, raw);
    if (ev) content = eventContent(ev, THEME);
  }
  return content ? { ...content, slug: slugify(content.title ?? ""), home: false } : item;
}
