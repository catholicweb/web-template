// Live preview: turns what the editor is editing into the page the build would make.
// Browser-safe (bundled into Layout.vue on demand).
import { buildEvents, sortEvents } from "./calendar-core.js";
import { typeKey, typeTitle, typePageData, planEventPages } from "./eventPages.js";
import { placeContent, typeContent, eventContent, registrationFor } from "./generatedPages.js";
import { buildConfigPages } from "./naming.js";
import { buildAutoNav, navLabel } from "./navLabels.js";
import { translateValue } from "./translate-core.js";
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
    // Same rule as fetch.js: a manual menu may live under pages.nav.
    nav: edited.pages ? (edited.nav ?? edited.pages.nav ?? []) : published.nav,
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
  return buildEvents({ ...config, calendar: { ...config.calendar, events: { list: [raw] } } }, new Date(0))[0];
}

// `source.kind`: "place" | "type" | "type-defaults" | "event" | "page" (or absent).
export function previewPageFor(source, item, ctx) {
  const { config, THEME } = ctx;
  let content;
  if (source?.kind === "place" && item.name) {
    content = placeContent(item, THEME);
  } else if (source?.kind === "type" && typeKey(item)) {
    const key = typeKey(item);
    content = {
      ...typeContent({ type: item, key, title: typeTitle(item), data: typePageData(config, item) }, THEME),
      ...registrationFor((ctx.calendar ?? []).filter((ev) => ev.type === key)),
    };
  } else if (source?.kind === "event" || source?.kind === "type-defaults") {
    // Defaults have no page of their own: show a sample event of the group.
    const type = config["event-types"]?.list?.find((t) => t.id === source.typeId);
    const raw = source.kind === "event" ? item : { type: source.typeId, title: typeTitle(type) };
    const ev = builtEvent(config, raw);
    if (ev) content = { ...eventContent(ev, THEME), ...registrationFor([ev]) };
  }
  return content ? { ...content, slug: slugify(content.title ?? ""), home: false } : item;
}

// The menu the next build would make from the unsaved config: { [lang]: items }.
export function previewNav(ctx) {
  const { config, calendar, THEME, NAMING, dictionary } = ctx;
  const authored = buildConfigPages(config, NAMING).filter((p) => p.slug !== "404");
  const taken = new Set(authored.map((p) => p.slug));
  const pages = [...authored];
  for (const place of config.info?.places ?? []) {
    if (!place?.name || place.createPage === false || taken.has(slugify(place.name))) continue;
    taken.add(slugify(place.name));
    pages.push({ ...placeContent(place, THEME), slug: slugify(place.name), group: "templos" });
  }
  const plan = planEventPages({ config, calendar, takenSlugs: taken });
  for (const entry of plan.typePages) pages.push({ ...typeContent(entry, THEME), slug: entry.slug, group: "eventos" });
  for (const { ev, slug } of plan.eventPages) pages.push({ ...eventContent(ev, THEME), slug, group: "eventos" });

  const tr = (text, lang) => translateValue(text, dictionary[lang] || {});
  const original = (p) => config.pages?.filenameMode === "original" || p.filenameMode === "original";
  const file = (p, lang) => NAMING.filename(original(p) ? p.slug : p.slug + ".md", p.title, lang);

  const manual = config.nav ?? [];
  if (manual.length) {
    const raw = config.pages?.list ?? [];
    const find = (link) =>
      authored.find((p) => String(p.id ?? p.name) === String(link) || p.name === link) ??
      (/^\d+$/.test(link) ? authored.find((p) => p.title === raw[link]?.title) : undefined);
    const nav = {};
    for (const lang of NAMING.TARGET_LANGS) {
      nav[lang] = manual.flatMap((group) => {
        const items = (group?.links ?? [])
          .map(find)
          .filter(Boolean)
          .map((p) => ({ text: tr(p.title, lang), link: "/" + file(p, lang).replace(/index$/, "") }));
        return items.length ? [{ text: navLabel(group.title, lang, dictionary), items }] : [];
      });
    }
    return nav;
  }

  return buildAutoNav(
    NAMING.TARGET_LANGS.flatMap((lang) =>
      pages.map((p) => ({
        path: file(p, lang) + ".md",
        data: {
          lang,
          title: tr(p.title, lang),
          home: p.home,
          group: p.group,
          sections: (p.sections ?? []).map((s) => ({ title: tr(s.title, lang) })),
        },
      })),
    ),
    dictionary,
  );
}
