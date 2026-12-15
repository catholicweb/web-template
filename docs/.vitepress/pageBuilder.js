// Isomorphic page builder: everything that turns an authored page (raw config
// sections) into renderable sections. No fs / node imports, so it runs both in the
// build adapter (createFiles.js) and in the browser (Layout.vue live preview).
//
// All state comes from a `ctx` built by createContext(); I/O (oembed scraping,
// geocoding, bible API) is injected via ctx.deps so Node and the browser can differ.
import MarkdownIt from "markdown-it";
import { applyComplexFilter, groupEvents, getAddress as rawGetAddress, assembleOrder, defaultTags, slugify, hasHeaderEvents } from "./utils.js";
import { translateObject } from "./translate-core.js";
import { createNaming, getCode } from "./naming.js";
import { getBibleReadings as rawGetBibleReadings, getAudio as rawGetAudio } from "./gospel.js";
import { getEventFAQ } from "./faq.js";
import { hasCoordinates } from "./generatedPages.js";
import { eventCardsFor, planEventPages, applyEventFilter, sectionFilter, softHorizon, EVENT_HORIZON_MONTHS } from "./eventPages.js";
import { buildDay } from "./calendar-view.js";
import { buildSummary } from "./summary.js";

const md = new MarkdownIt({ html: true, linkify: true, breaks: true });

// Tolerant reads: fields may sit top-level (legacy layout) or nested per the
// editor's tabbed schema (site.* / pages.languages).
export function getConfigFrom(config = {}) {
  const s = config.site ?? {};
  return {
    title: config.title ?? s.title,
    description: config.description ?? s.description,
    image: config.image ?? s.image,
    icon: config.icon ?? s.icon,
    languages: config.languages ?? config.pages?.languages ?? s.languages,
    theme: config.theme ?? s.theme ?? {},
    siteurl: config.dev?.siteurl ?? s.siteurl,
  };
}

// Resolve a media path (/media/...) to its remote URL. Absolute URLs pass through.
// `data`/`slug` only matter for configs without `_media.base`.
export function createResolveMedia(config, { data = "https://data.parroquia.app", slug = "" } = {}) {
  const base = () => config?._media?.base || `${String(data).replace(/\/$/, "")}/${slug}`;
  return (url) => {
    if (!url) return url;
    if (/^(https?:)?\/\//.test(url)) return url;
    if (url.startsWith("/media/")) {
      const token = url.replace(/^\/media\//, "").replace(/\//g, "-");
      return `${base()}/${token}`;
    }
    return url;
  };
}

// ---- browser-safe default deps (Node's createFiles.js passes the raw ones) ----
const memo = (fn) => {
  const cache = new Map();
  return (...args) => {
    const k = JSON.stringify(args);
    if (!cache.has(k)) cache.set(k, fn(...args));
    return cache.get(k);
  };
};
const safe = (fn, fallback) => async (...args) => {
  try {
    return await fn(...args);
  } catch (e) {
    console.warn("preview dep failed (non-fatal):", e?.message || e);
    return fallback;
  }
};
// open-graph-scraper is Node-only; in the browser links render as bare cards.
const stubPreview = async (url) => ({ type: "link", src: url, title: "", description: "", image: "", aspect: 16 / 9 });
const browserDeps = {
  getPreview: stubPreview,
  getAddress: memo(rawGetAddress),
  getAudio: safe(rawGetAudio, { audios: [], books: [] }),
  getBibleReadings: safe(rawGetBibleReadings, undefined),
};

export function createContext({ config = {}, calendar = [], videos = [], instagram = [], dictionary = {}, deps = {}, media = {} } = {}) {
  const CFG = getConfigFrom(config);
  const NAMING = createNaming({ languages: CFG.languages, dictionary });
  const pages = (config.pages?.list ?? []).map((p) => ({ ...p, slug: NAMING.resolveSlug(p) }));
  return {
    config,
    CFG,
    THEME: CFG.theme,
    NAMING,
    pages,
    calendar,
    videos,
    instagram,
    dictionary,
    resolveMedia: createResolveMedia(config, media),
    deps: { ...browserDeps, ...deps },
  };
}

// Raw authored page -> the shape autocomplete/finalize expect.
export function prepare(page, slug = page?.slug) {
  const home = slug == "index" || !!page?.home;
  return {
    ...page,
    sections: Array.isArray(page?.sections) ? page.sections.map((s, i) => ({ ...s, _block: s._block || s.type, index: i })) : page?.sections,
    home,
    source: page?.source || (home ? "/" : "/" + (slug ?? "")),
  };
}

// Pipeline: prepare() -> autocomplete() once per page (language-independent: network
// lookups, event filtering) -> finalize() once per language.
//
// finalize(): translate, then bake media / markdown / grouped events.
export async function finalize(data, lang, ctx, { equiv } = {}) {
  const out = translateObject(data, ctx.dictionary?.[lang] || {});
  out.lang = lang;
  if (equiv) out.equiv = equiv;
  await postComplete(out, ctx);
  return out;
}

export function render(text, index = 1) {
  if (typeof text !== "string") return "";
  const loading = index >= 1 ? 'fetchpriority="low" loading="lazy"' : 'fetchpriority="high" loading="eager"';
  return md.render(text).replaceAll("<img ", "<img " + loading + " ");
}


// Links to the generated place pages, for the calendar tables: { "<place name>": "/<page>" }.
// Same rule as createFiles.js: a page is generated for every named place (unless its
// `createPage` is false). The href
// follows the emitted file name of `lang` (translated title), so it is language-specific
// and already carries the language prefix. Keyed by the authored name, which is what the
// events' `locations` hold (that field is not translated).
export function placeLinksFor(ctx, lang) {
  const { config, NAMING } = ctx;
  const links = {};
  for (const place of config?.info?.places ?? []) {
    if (!place || !place.name || place.createPage === false) continue;
    links[place.name] = "/" + NAMING.filename(slugify(place.name) + ".md", place.name, lang);
  }
  return links;
}


const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
// Markdown -> plain text (no tags, entities decoded, whitespace collapsed).
export function plainText(markdown) {
  if (typeof markdown !== "string") return "";
  return md
    .render(markdown)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>|<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m])
    .replace(/[<>]/g, "")
    .replace(/"/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

// Meta description from the start of the first visible text block, cut at a word boundary.
// Must run before postComplete renders the sections' markdown to HTML.
export function descriptionFromSections(sections, max = 160) {
  for (const s of Array.isArray(sections) ? sections : []) {
    if (!s || typeof s.html !== "string" || s.tags?.includes?.("hidden")) continue;
    const text = plainText(s.html);
    if (!text) continue;
    if (text.length <= max) return text;
    const cut = text.slice(0, max - 1);
    const sp = cut.lastIndexOf(" ");
    return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.\-]+$/, "") + "…";
  }
  return "";
}

// Lowercase words only, without accents or punctuation.
const words = (text) => String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";

// Does a video / post mention `name` (as whole words) in its title or playlist?
// Used by the automatic feed sections (`match`); without a name everything passes.
export function mentions(item, name) {
  if (name === undefined) return true;
  const needle = words(name);
  return !!needle && [item?.title, item?.playlist].some((text) => ` ${words(text)} `.includes(` ${needle} `));
}

export async function postComplete(fm, ctx) {
  if (!fm.sections) return;
  const { NAMING, videos, instagram } = ctx;
  const { getAudio, getBibleReadings } = ctx.deps;
  // Resolve every media image to its remote URL up front.
  bakeMedia(fm, ctx.resolveMedia);
  // The meta description lives in its own key: `description` is also read by cross-page cards
  // (blocks.data.js), so it is never filled in here. config.js hands `metaDescription` to VitePress.
  // Must run before the sections' markdown is rendered to HTML below.
  const summary = buildSummary(fm, { text: descriptionFromSections(fm.sections, 600), siteTitle: ctx.CFG?.title });
  if (summary) fm.metaDescription = summary;
  addMeta(fm, ctx);
  await completeSections(fm, ctx);

  // FAQ derived from the page's events — computed once (it doesn't depend on per-section state).
  if (fm.events) {
    fm.faq = getEventFAQ(fm.events, fm.lang);
  }
}

// Per-language rendering of `fm.sections` (also used for the group overview's nested sections).
async function completeSections(fm, ctx) {
  const { NAMING, videos, instagram } = ctx;
  const { getAudio, getBibleReadings } = ctx.deps;
  for (var i = 0; i < fm.sections.length; i++) {
    if (typeof fm.sections[i].html === "string") {
      fm.sections[i].html = render(fm.sections[i].html, i);
      fm.sections[i].type = "text";
      fm.sections[i]._block = "gallery";
    }
    if (fm.sections[i]._block == "legal") {
      fm.sections[i].html = render(fm.sections[i].legal, i);
      fm.sections[i].type = "text";
      fm.sections[i]._block = "gallery";
    }
    if (fm.sections[i].elements && fm.sections[i].elements[0]?.html) {
      for (var j = 0; j < fm.sections[i].elements.length; j++) {
        fm.sections[i].elements[j].html = render(fm.sections[i].elements[j].html, i);
      }
    }
    if (fm.sections[i].elements && fm.sections[i].elements[0]?.file) {
      fm.sections[i].elements = fm.sections[i].elements.map((elem) => {
        if (elem.file) {
          elem.link = "/" + NAMING.filename(elem.file, elem.title, fm.lang).replace("index", "");
        }
        return elem;
      });
    }

    // Default tags below only apply when the user has not picked a tag of the same
    // group (layout / size) themselves; see defaultTags() in utils.js.

    // "video-gospel" renders the audio+books reading set for the *current* page
    // language: filters become the book list, elements the audio tracks, all
    // laid out in one horizontal strip by default.
    if (fm.sections[i]._block == "video-gospel") {
      const { audios, books } = await getAudio(fm.lang);
      fm.sections[i].filters = books;
      fm.sections[i].query = false;
      fm.sections[i].elements = audios;
      fm.sections[i].tags = defaultTags(fm.sections[i].tags, ["horizontal"]);
      if (!fm.sections[i].elements.length) (fm.sections[i].tags ??= []).push("hidden");
    }
    // "video-channel" slices the site's YouTube uploads by keyword: an optional
    // `filter` narrows globally, `filters[]` is a word-allowlist, and each match
    // gets an embeddable iframe src + YouTube thumbnail.
    if (fm.sections[i]._block == "video-channel") {
      fm.sections[i].elements = videos
        .filter((obj) => mentions(obj, fm.sections[i].match))
        .filter((obj) =>
          JSON.stringify(obj)
            .toLowerCase()
            .includes((fm.sections[i].filter || "").toLowerCase()),
        )
        .filter((item) => {
          const haystack = JSON.stringify(item).toLowerCase();
          if (!fm.sections[i].filters) return true;
          return fm.sections[i].filters.some((word) => haystack.includes(word?.toLowerCase()));
        })
        .map((v) => ({ ...v, src: `https://www.youtube.com/embed/${v.videoId}?autoplay=1`, image: `https://img.youtube.com/vi/${v.videoId}/hqdefault.jpg` }))
        .slice(0, 150);
      // TODO: Decide if we want the videos to be added here or on the Video.vue component (not on both...)

      if (fm.sections[i].filters?.length) {
        //(fm.sections[i].tags ??= []).push("vertical", "small");
      } else {
        fm.sections[i].tags = defaultTags(fm.sections[i].tags, ["horizontal", "medium"]);
      }
      if (!fm.sections[i].elements.length) (fm.sections[i].tags ??= []).push("hidden");
    } else if (fm.sections[i]._block == "video-instagram") {
      fm.sections[i].elements = instagram
        .filter((obj) => mentions(obj, fm.sections[i].match))
        .filter((obj) =>
          JSON.stringify(obj)
            .toLowerCase()
            .includes((fm.sections[i].filter || "").toLowerCase()),
        )
        .filter((item) => {
          const haystack = JSON.stringify(item).toLowerCase();
          if (!fm.sections[i].filters) return true;
          return fm.sections[i].filters.some((word) => haystack.includes(word?.toLowerCase()));
        })
        .map((v) => ({ ...v, src: v.url || `https://www.instagram.com/p/${v.videoId || ""}/embed/`, image: v.image || v.thumbnailUrl || "" }))
        .slice(0, 150);
      (fm.sections[i].tags ??= []).push("mansonry");
      if (!fm.sections[i].elements.length) (fm.sections[i].tags ??= []).push("hidden");
    } else if (fm.sections[i]._block == "calendar") {
      const order = assembleOrder(fm.sections[i]);
      fm.sections[i].events = groupEvents(fm.sections[i].events, order);
      fm.sections[i].placeLinks = placeLinksFor(ctx, fm.lang);
      // Day of the build: what Calendar.vue renders (and hydrates) with, until the browser knows its own date.
      fm.sections[i].builtAt = buildDay();
    } else if (fm.sections[i]._block == "map" && fm.sections[i].markers) {
      const links = placeLinksFor(ctx, fm.lang);
      fm.sections[i].markers = fm.sections[i].markers.map((m) => ({ ...m, url: links[m.name] || "" }));
    } else if (fm.sections[i]._block == "overview") {
      for (const item of fm.sections[i].items ?? []) await completeSections({ lang: fm.lang, sections: item.sections }, ctx);
    } else if (fm.sections[i]._block == "gospel") {
      fm.sections[i].gospel = await getBibleReadings({ lang: getCode(fm.lang), date: new Date(), gospelOnly: !fm.sections[i].readings });
    }

  }
}


// Resolve a `_block:"links"` value that is a page ref (stable `id`) into a
// card element carrying that page's data plus a `file` set to the page's output
// slug, so postComplete's link builder (lines ~212-219) emits a correct
// per-language href — mirroring navBar.resolveLink. Returns null for .md paths,
// external URLs, and unknown refs; the caller then falls back to getPreview.
export function resolveLinkElement(url, pages, translatedNames) {
  if (
    typeof url !== "string" ||
    url.endsWith(".md") ||
    /^(https?:)?\/\//.test(url) ||
    url.startsWith("/")
  ) {
    return null;
  }
  const s = url;
  const page =
    pages.find((p) => p.id != null && String(p.id) === s) ||
    pages.find((p) => p.name != null && String(p.name) === s);
  if (!page) return null;
  const file = page.slug + (translatedNames ? ".md" : ""); // index.md / index both handled by filename()
  return { title: page.title || "", description: page.description || "", image: page.image || "", aspect: 16 / 9, file };
}


// Group overview: one entry per upcoming event matching `filter` that has content of its own
// (past events are already left out of the calendar). Its sections go through the same
// transforms as page sections.
async function overviewItems(filter, pages, ctx) {
  const items = [];
  for (const ev of ctx.calendar) {
    if (!applyEventFilter(ev, filter)) continue;
    const own = ctx.eventContent?.get(ev) ?? ev.ownContent;
    if (!own) continue;
    const sections = [
      ...(own.text ? [{ type: "text", html: own.text }] : []),
      ...(own.images.length ? [{ type: "gallery", images: [...own.images] }] : []),
      ...structuredClone(own.sections).filter((s) => (s._block || s.type) !== "overview"), // no recursion
    ];
    const inner = prepare({ sections }, "overview");
    // No header events for the nested content
    await autocomplete(inner, pages, { ...ctx, THEME: {} });
    items.push({ title: ev.title, dates: ev.dates, times: ev.times, byday: ev.byday, locations: ev.locations, link: ev.link, sections: inner.sections });
  }
  return items;
}


const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k]]));

// Map section with `places` (ids, or names, of info.places): Map.vue centres on their
// `markers`. The first one also stands for the section (address, SEO), replacing any
// hand-typed coordinates. Without `places` the section is left as it was.
export function selectPlaces(section, places = []) {
  const markers = (Array.isArray(section.places) ? section.places : [])
    .map((ref) => places.find((p) => p && (String(p.id) === String(ref) || p.name === ref)))
    .filter((p) => p && hasCoordinates(p.geo))
    .map((p) => ({ name: p.name, geo: p.geo, address: p.address || "", image: p.images?.[0] || p.image || "" }));
  if (!markers.length) return;
  const [{ name, geo, address, image }] = markers;
  Object.assign(section, { markers, name, geo, address, image });
}

export async function autocomplete(fm, pages = [], ctx) {
  const { config, THEME, calendar } = ctx;
  const { getPreview, getAddress } = ctx.deps;
  console.log("autocomplete: ", fm.title);
  if (!fm.image) fm.image = config?.theme?.image
  if (!fm.sections) return;
  const translatedNames = config.pages?.filenameMode !== "original";
  for (var i = 0; i < fm.sections.length; i++) {
    fm.sections[i].index = i;
    if (fm.sections[i].links) {
      fm.sections[i].elements = await Promise.all(
        fm.sections[i].links.map((url) => resolveLinkElement(url, pages, translatedNames) || getPreview(url))
      );
    }
    if (fm.sections[i]._block == "links") {
      fm.sections[i]._block = "gallery-feature";
      fm.sections[i].type = "team-cards"; // fm.sections[i].type || 
      fm.sections[i].tags = defaultTags(fm.sections[i].tags, ["small"]);
    } else if (fm.sections[i]._block == "gallery-feature") {
      fm.sections[i].type = "team-cards";
      fm.sections[i].tags = defaultTags(fm.sections[i].tags, ["small"]);
    } else if (fm.sections[i].type == 'gallery' && fm.sections[i].images) {
      fm.sections[i].elements = fm.sections[i].images.filter(Boolean).map((i) => {
        return { title: "", description: "", image: i };
      });
      fm.sections[i].type = "gallery";
      fm.sections[i].tags = defaultTags(fm.sections[i].tags, ["small"]);
      if (!fm.sections[i].elements.length) (fm.sections[i].tags ??= []).push("hidden");
    } else if (fm.sections[i]._block == "calendar") {
      // The filter may include the opt-in `withinHorizon` term (see applyEventFilter). A calendar
      // does not drop the far events: it keeps them and sets `horizon` (months), so Calendar.vue
      // collapses them behind a "show more" button. `!withinHorizon` still filters.
      fm.sections[i].filter = sectionFilter(fm.sections[i]);
      const soft = softHorizon(fm.sections[i].filter);
      const { eventTitle } = fm.sections[i]; // generated single-event pages
      fm.sections[i].events = calendar.filter((obj) => (eventTitle ? obj.title === eventTitle : applyEventFilter(obj, fm.sections[i].filter, new Date(), { soft })));
      if (soft) fm.sections[i].horizon = EVENT_HORIZON_MONTHS;
      if (!fm.sections[i].events?.length) (fm.sections[i].tags ??= []).push("hidden");
    } else if (fm.sections[i]._block == "overview") {
      fm.sections[i].items = await overviewItems(sectionFilter(fm.sections[i]), pages, ctx);
      if (!fm.sections[i].items.length) (fm.sections[i].tags ??= []).push("hidden");
    } else if (fm.sections[i]._block == "eventCards") {
      // One card per event of the selected types (legacy), plus a card for every
      // other type/event that has its own page (see eventPages.js).
      const plan = ctx.eventPages ?? planEventPages({ config, calendar, takenSlugs: new Set(pages.map((p) => p.slug)) });
      fm.sections[i].events = eventCardsFor({ ...pick(fm.sections[i], ["eventsToShow", "excludeSelected", "when", "nextMonth", "showWithoutPage"]), calendar, config, plan });
      // Masonry is the default layout, but any layout tag the user picked wins.
      fm.sections[i].tags = defaultTags(fm.sections[i].tags, ["visualCards", "masonry", "free-masonry"]);
      if (!fm.sections[i].events?.length) (fm.sections[i].tags ??= []).push("hidden");
    } else if (fm.sections[i]._block == "map") {
      selectPlaces(fm.sections[i], config?.info?.places);
      const [latitude, longitude] = fm.sections[i].geo?.split(",").map((s) => Number(s.trim())) || [];
      if (!fm.sections[i].address) {
        const extra = await getAddress(latitude, longitude, fm.sections[i].name);
        fm.sections[i] = { ...extra, ...fm.sections[i], address: extra.address || fm.sections[i].address };
      }
    }
  }

  // 47herri nav style: the home page shows every non-recurring event ("byday:empty"),
  // generated pages show their own events (`eventScope`), and other pages the events
  // matching the page title. Outside the loop: a page may have no sections at all.
  if (hasHeaderEvents(THEME)) {
    const { eventTitle, filter = fm.home ? "byday:empty" : fm.title } = fm.eventScope ?? {};
    fm.events = calendar.filter((obj) => (eventTitle ? obj.title === eventTitle : applyComplexFilter(obj, filter)));
    fm.faq = getEventFAQ(fm.events, fm.lang);
  }
  // Sections tagged "hidden" are NOT dropped here: they're filtered out at render
  // time by Layout.vue (v-if="!section.tags?.includes('hidden')").
}


// Rewrite every image/media field in a page's data to its remote URL, so
// runtime components simply render an absolute URL. Applies under keys
// `image` / `images` anywhere in the tree (sections, elements, events, page).
export function bakeMedia(node, resolveMedia) {
  if (Array.isArray(node)) {
    for (const item of node) bakeMedia(item, resolveMedia);
    return node;
  }
  if (node && typeof node === "object") {
    for (const k of Object.keys(node)) {
      if (k === "image" || k === "images") {
        if (Array.isArray(node[k])) node[k] = node[k].map((i) => (typeof i === "string" ? resolveMedia(i) : i));
        else if (typeof node[k] === "string") node[k] = resolveMedia(node[k]);
      } else {
        bakeMedia(node[k], resolveMedia);
      }
    }
  }
  return node;
}


export function addMeta(fm, ctx) {
  const { CFG } = ctx;
  const imageURL = ctx.resolveMedia;
  const site = (CFG.siteurl || "").replace(/\/$/, "");
  const absoluteURL = (url) => (url.startsWith("/") ? site + url : url);
  const title = fm.title || CFG.title;
  const description = fm.metaDescription || fm.description || CFG.description;
  const image = imageURL(fm.image || CFG.image);
  fm.head ??= [];
  // This page's own public URL (the equiv entry of its language, same format as hreflang).
  const self = site ? fm.equiv?.find((e) => e.lang === fm.lang) : undefined;
  const canonical = self ? absoluteURL(self.href).replace(/index$/, "") : undefined;
  if (canonical) {
    fm.head.push(["link", { rel: "canonical", href: canonical }]);
    fm.head.push(["meta", { property: "og:url", content: canonical }]);
  }
  fm.head.push(["meta", { property: "og:type", content: "website" }]);
  if (CFG.title) fm.head.push(["meta", { property: "og:site_name", content: CFG.title }]);
  fm.head.push(["meta", { property: "og:title", content: title }]);
  fm.head.push(["meta", { property: "og:description", content: description }]);
  fm.head.push(["meta", { property: "og:image", content: image }]);
  fm.head.push(["meta", { property: "twitter:card", content: "summary_large_image" }]);
  fm.head.push(["meta", { property: "twitter:title", content: title }]);
  fm.head.push(["meta", { property: "twitter:description", content: description }]);
  fm.head.push(["meta", { property: "twitter:image", content: image }]);

  if (!fm?.equiv) return;
  for (var i = 0; i < fm.equiv.length; i++) {
    const href = absoluteURL(fm.equiv[i].href).replace(/index$/, "");
    // The first language is the x-default AND still needs its own language entry.
    if (i == 0) fm.head.push(["link", { rel: "alternate", hreflang: "x-default", href }]);
    fm.head.push(["link", { rel: "alternate", hreflang: getCode(fm.equiv[i].lang), href }]);
  }
}

