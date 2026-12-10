// Content of the pages the build generates for places, event types and events. There are
// no editable templates: every page is
//   1. its events (a calendar, unless the site already shows events in the header)
//   2. an intro (text, plus a gallery when there is more than one image)
//   3. the custom sections authored for that item (type pages: then the overview of its events)
//      followed by the YouTube videos and Instagram posts that mention its name
//   4. a map, only when there are coordinates
import { hasHeaderEvents } from "./utils.js";

const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);

// Feed sections added to every generated page; pageBuilder hides the ones with no matches.
export const FEED_SECTIONS = [
  { _block: "video-channel", title: "Canal de Youtube" },
  { _block: "video-instagram", title: "Cuenta de Instagram" },
];

export function hasCoordinates(geo) {
  if (typeof geo !== "string") return false;
  const parts = geo.split(",").map((s) => s.trim());
  return parts.length === 2 && parts.every((p) => p !== "" && Number.isFinite(Number(p)));
}

// `scope` says which events belong to the page: { filter } (calendar filter syntax) or
// { eventTitle } (exact title, safe for titles containing `&` or `|`). The same scope is
// used by the calendar section and by the header events (pageBuilder.autocomplete).
export function generatedPage({ theme, scope, text, images, sections, overview, map, name } = {}) {
  const pics = asList(images);
  const out = [];
  if (!hasHeaderEvents(theme)) out.push({ _block: "calendar", ...scope });
  if (typeof text === "string" && text.trim()) out.push({ type: "text", html: text });
  if (pics.length > 1) out.push({ type: "gallery", images: [...pics] });
  out.push(...structuredClone(asList(sections)));
  if (overview) out.push({ _block: "overview", filter: overview });
  if (name) {
    // A hand-made section of the same kind replaces the automatic one.
    const authored = new Set(asList(sections).map((s) => s._block || s.type));
    out.push(...FEED_SECTIONS.filter((s) => !authored.has(s._block)).map((s) => ({ ...s, match: name })));
  }
  if (hasCoordinates(map?.geo)) {
    out.push({ _block: "map", name: map.name, geo: map.geo, ...(map.address ? { address: map.address } : {}), ...(map.focus ? { focus: true } : {}) });
  }
  return { sections: out, eventScope: scope, ...(pics.length ? { image: pics[0] } : {}) };
}
