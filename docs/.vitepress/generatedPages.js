// Content of the pages the build generates for places, event types and events. There are
// no editable templates: every page is
//   1. its events (a calendar, unless the site already shows events in the header)
//   2. an intro (text, plus a gallery when there is more than one image)
//   3. the custom sections authored for that item (type pages: then the overview of its events)
//   4. a map, only when there are coordinates
import { hasHeaderEvents } from "./utils.js";

const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);

export function hasCoordinates(geo) {
  if (typeof geo !== "string") return false;
  const parts = geo.split(",").map((s) => s.trim());
  return parts.length === 2 && parts.every((p) => p !== "" && Number.isFinite(Number(p)));
}

// `scope` says which events belong to the page: { filter } (calendar filter syntax) or
// { eventTitle } (exact title, safe for titles containing `&` or `|`). The same scope is
// used by the calendar section and by the header events (pageBuilder.autocomplete).
export function generatedPage({ theme, scope, text, images, sections, overview, map } = {}) {
  const pics = asList(images);
  const out = [];
  if (!hasHeaderEvents(theme)) out.push({ _block: "calendar", ...scope });
  if (typeof text === "string" && text.trim()) out.push({ type: "text", html: text });
  if (pics.length > 1) out.push({ type: "gallery", images: [...pics] });
  out.push(...structuredClone(asList(sections)));
  if (overview) out.push({ _block: "overview", filter: overview });
  if (hasCoordinates(map?.geo)) {
    out.push({ _block: "map", name: map.name, geo: map.geo, ...(map.address ? { address: map.address } : {}), ...(map.focus ? { focus: true } : {}) });
  }
  return { sections: out, eventScope: scope, ...(pics.length ? { image: pics[0] } : {}) };
}
