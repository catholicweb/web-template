// Pure helpers for the auto-generated nav. Browser-safe (no fs / node imports)
// so they can be unit-tested without the build environment.
import { getCode, slugify } from "./utils.js";
import { translateValue } from "./translate-core.js";

// Hardcoded translations of the main menus, keyed by the lowercase Spanish
// source label, then by language code. They win over the LLM dictionary so the
// menu names are always the ones we picked. Languages missing here fall back to
// the dictionary (see tr() in navBar.js).
//
// "Actividades" is deliberately a broad word (activities, events and the groups
// that run them). If you would rather stress groups, swap that row for
// Comunidad / Community / Komunitatea / Communauté ...
export const NAV_LABELS = {
  portada: { es: "Portada", en: "Home", eu: "Hasiera", fr: "Accueil", ca: "Inici", de: "Startseite", it: "Home", pt: "Início" },
  parroquias: { es: "Parroquias", en: "Parishes", eu: "Parrokiak", fr: "Paroisses", ca: "Parròquies", de: "Pfarreien", it: "Parrocchie", pt: "Paróquias" },
  actividades: { es: "Actividades", en: "Activities", eu: "Jarduerak", fr: "Activités", ca: "Activitats", de: "Aktivitäten", it: "Attività", pt: "Atividades" },
};

// Hardcoded translation of a nav label, or undefined when there is none.
// `lang` is either "Label:code" (as authored in config.languages) or a bare code.
export function translateNavLabel(label, lang) {
  if (typeof label !== "string" || typeof lang !== "string") return undefined;
  return NAV_LABELS[label.trim().toLowerCase()]?.[getCode(lang)];
}

const collators = new Map();

// Comparator for nav items ({ text, link }) that sorts alphabetically with the
// rules of the item's language: accents and case are ignored ("Álamo" ~ "alamo"),
// numbers sort by value ("2" before "10") and each language uses its own alphabet
// (Spanish ñ after n, Cyrillic, Arabic...). Ties fall back to the link so the
// order is deterministic.
export function navComparator(lang) {
  const code = getCode(lang);
  if (!collators.has(code)) {
    const opts = { sensitivity: "base", numeric: true };
    let collator;
    try {
      collator = new Intl.Collator(code, opts);
    } catch {
      collator = new Intl.Collator(undefined, opts); // malformed language tag
    }
    collators.set(code, collator);
  }
  const collator = collators.get(code);
  return (a, b) => collator.compare(a?.text ?? "", b?.text ?? "") || String(a?.link ?? "").localeCompare(String(b?.link ?? ""));
}

// Labels for the auto-generated nav. NOTE: translate.js extracts every quoted
// string of this object (regex on the source) so they get translated — keep the
// object literal flat, with double-quoted values. `home` is the label of the
// home page entry; the other keys are page `group` names.
const groupLabels = { home: "Portada", templos: "Parroquias", eventos: "Actividades" };

// Hardcoded translation first, then the LLM dictionary, then the source text.
export function navLabel(str, lang, dictionary = {}) {
  return translateNavLabel(str, lang) || translateValue(str, dictionary[lang] || {}) || str;
}

// The automatic menu. `files`: [{ path: "eu/misa.md", data: frontmatter }]. Used by the
// build (navBar.js) and by the editor's live preview (previewSource.js).
export function buildAutoNav(files, dictionary = {}) {
  const groups = {}; // lang -> { groupKey -> { text, link, group? }[] }
  const flat = {};    // lang -> array of flat nav items
  const homes = {};   // lang -> home nav item (always listed first)

  for (const { path: f, data } of files) {
    if (!data.lang) continue;

    const lang = data.lang;
    const base = "/" + f.replace(/index\.md$/, "").replace(/\.md$/, "");

    // The home page is shown as the first nav entry ("Portada" / translated).
    if (data.home || /(^|\/)index\.md$/.test(f)) {
      homes[lang] ??= { text: navLabel(groupLabels.home, lang, dictionary), link: base };
      continue;
    }

    const sections = data.sections ?? [];

    const items = sections
      .filter((s) => s?.title?.trim())
      .map((s) => ({
        text: s.title.trim(),
        link: `${base}#${slugify(s.title)}`,
      }));

    const pageNav = items.length ? { text: data.title, items, link: base } : { text: data.title, link: base };
    const groupKey = data.group;

    if (groupKey) {
      (groups[lang] ??= {})[groupKey] ??= [];
      groups[lang][groupKey].push(pageNav);
    } else {
      (flat[lang] ??= []).push(pageNav);
    }
  }

  // Home first, then the loose pages, then the menus. Everything but the home is
  // sorted alphabetically using the rules of each language.
  const nav = {};
  for (const lang of new Set([...Object.keys(homes), ...Object.keys(flat), ...Object.keys(groups)])) {
    const byText = navComparator(lang);
    const langNav = homes[lang] ? [homes[lang]] : [];
    langNav.push(...[...(flat[lang] || [])].sort(byText));
    const menus = Object.entries(groups[lang] || {})
      .filter(([, children]) => children?.length) // don't show empty groups
      .map(([key, children]) => ({ text: navLabel(groupLabels[key] || key, lang, dictionary), items: [...children].sort(byText) }))
      .sort(byText);
    langNav.push(...menus);
    nav[lang] = langNav;
  }
  return nav;
}
