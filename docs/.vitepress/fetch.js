#!/usr/bin/env node
/**
 * fetch.js — pre-adapter: materialize the remote site data into ./docs/public/
 * BEFORE the createFiles.js adapter runs.
 *
 * The site's content is now a single remote JSON document (the site config),
 * served publicly from the data host:
 *
 *     {DATA}/{slug}/config.json
 *
 * Every page lives inside it under `pages.list` (the index page is marked
 * `protected: "Portada"`, the per-town template `protected: "Plantilla
 * pueblos"`), events under `calendar.events`, and media is served remotely.
 *
 * The fetch step also materializes the per-site data files the adapter used to
 * re-download during the build, so every local file is ready before
 * createFiles.js runs:
 *
 *     {siteurl}/dictionary.json        (translation cache, deployed at site root)
 *     {siteurl}/videos.json        (known-videos list, from the deployed site, falling back to the data host)
 *     {siteurl}/buildtimecache.json    (persisted build-time fetch cache)
 *     {siteurl}/instagram.json         (known Instagram posts)
 *     {siteurl}/instagram/*            (their self-hosted thumbnails, restored into docs/public/instagram/)
 *     {siteurl}/url-index.json         (page id -> URL history, drives the _redirects file; strict, see downloadUrlIndex)
 *
 * All of them are best-effort: a 404 just means the previous deploy hadn't
 * published them yet, and the adapter starts fresh.
 *
 * It normalizes the (optionally nested) config into the flat shape the
 * template consumers expect (title/description/languages/theme/social/... at
 * top level) and injects `_media = { base, slug }` so runtime components and
 * the build can construct remote media URLs.
 *
 * Env overrides:
 *   SITE_SLUG         slug to fetch (or pass as CLI arg)
 *   PARROQUIA_DATA    public data host (default https://data.parroquia.app)
 *   PARROQUIA_LOCAL_ROOT  where to write (default ./docs/public)
 *
 * CLI:
 *   node fetch.js <slug>
 */

'use strict';

import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { restoreInstagramImages } from "./instagram-images.js";
import { INDEX_FILE, emptyIndex, parseIndex } from "./urlIndex.js";

const DATA = (process.env.PARROQUIA_DATA || 'https://data.parroquia.app').replace(/\/$/, '');
const LOCAL_ROOT = process.env.PARROQUIA_LOCAL_ROOT
  ? path.resolve(process.env.PARROQUIA_LOCAL_ROOT)
  : path.join(process.cwd(), 'docs', 'public');

/**
 * Tolerant JSON parse. The live config.json occasionally carries trailing
 * commas (legal in the edited/pretty-printed data but invalid strict JSON),
 * so we strip `,` before any `}`/`]` before handing it to JSON.parse.
 */
export function parseJSON(text, fallback = {}) {
  try {
    const cleaned = text.replace(/,(\s*[}\]])/g, "$1");
    return JSON.parse(cleaned);
  } catch (err) {
    console.error("fetch: could not parse config JSON:", err.message);
    return fallback;
  }
}

/**
 * Normalize the raw (possibly nested / tabbed) config into the flat top-level
 * shape the template consumers read (config.js, css.js, seo.js, createFiles.js,
 * translate.js, youtube.js). Non-config payload blocks (pages / calendar /
 * event-types) are kept intact.
 */
function slugToTitle(slug) {
  if (!slug) return '';
  return slug
    .split('-')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

export function normalizeConfig(raw, slug) {
  const s = raw.site ?? {};
  const pages = raw.pages ?? {};
  const cfg = {
    ...raw,
    title: raw.title || s.title || raw.info?.title,
    description: raw.description || s.description || raw.info?.description,
    image: raw.image || s.image || raw.theme?.image,
    icon: raw.icon || s.icon || raw.theme?.icon,
    languages: raw.languages ?? pages.languages ?? s.languages,
    theme: raw.theme ?? s.theme ?? {},
    social: raw.social ?? s.social,
    collaborators: raw.collaborators ?? s.collaborators,
    bank: raw.bank ?? s.bank,
    nav: raw.nav ?? pages.nav ?? [],
    dev: raw.dev ?? s.dev ?? {},
    // Runtime/remote-media helper info. Kept separate from site-authored fields.
    _media: {
      base: `${DATA}/${raw._media?.slug ?? ""}`,
    },
  };
  // Normalize dev.siteurl via siteOrigin (forces https://, returns valid origin)
  const d = cfg.dev;
  if (d && d.siteurl) {
    d.siteurl = siteOrigin(cfg, slug);
  }
  return cfg;
}

/**
 * Download and normalize the site config, writing it to docs/public/config.json.
 * Returns the parsed (normalized) config.
 */
export async function fetchConfig(slug) {
  if (!slug) throw new Error("fetchConfig: no slug provided (set SITE_SLUG or pass <slug>)");
  const url = `${DATA}/${slug}/config.json?t=${Date.now()}`;
  console.log(`fetch: downloading ${url}`);
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) {
    throw new Error(`fetch: ${url} -> ${res.status}`);
  }
  const text = await res.text();
  const raw = parseJSON(text, {});
  if (!raw.info?.title) {
    raw.info = raw.info || {};
    raw.info.title = slugToTitle(slug);
  }
  if (!raw.theme?.image) {
    raw.theme = raw.theme || {};
    raw.theme.image = 'https://images.unsplash.com/photo-1546374232-3ec12be8caa6?ixlib=rb-4.1.0&w=1600&q=80&fit=crop&auto=format&photographer=DDP';
  }
  const config = normalizeConfig({ ...raw, _media: { ...(raw._media || {}), slug } }, slug);
  config._media.base = `${DATA}/${slug}`;
  await fsp.mkdir(LOCAL_ROOT, { recursive: true });
  await fsp.writeFile(path.join(LOCAL_ROOT, "config.json"), JSON.stringify(config, null, 2));
  console.log(`fetch: wrote ${path.join(LOCAL_ROOT, "config.json")}`);
  return config;
}

/**
 * The site's canonical public origin — the same resolution translate.js used
 * when fetching the published dictionary: prefer config.dev.siteurl, else fall
 * back to https://{slug}.parroquia.app.
 *
 * SECURITY NOTE (acknowledged, see SANITY.md): `config` is downloaded,
 * untrusted content, so `config.dev.siteurl` can point the build's server-side
 * fetch at any HTTPS origin (SSRF). Scheme is restricted to https; the host is
 * not allow-listed against the data host. Hardening was deferred under Focused
 * scope.
 */
export function siteOrigin(config, slug) {
  let origin = `https://${slug}.parroquia.app`;
  let siteurl = config?.dev?.siteurl;
  if (siteurl) {
    siteurl = siteurl.replace(/^http:\/\//i, "https://");
    if (!/^https?:\/\//i.test(siteurl)) siteurl = "https://" + siteurl;
    return new URL(siteurl).origin;
  }
  return origin;
}

async function exists(file) {
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Best-effort materialization of a site data file (dictionary.json, videos.json,
 * buildtimecache.json) into LOCAL_ROOT, so every local file is ready before
 * createFiles.js runs. These are published by the *previous* deploy (dictionary
 * + buildtimecache at the site root, videos.json at {DATA}/{slug}), so a 404
 * just means "first build": keep any existing local copy, else write the
 * fallback so the consumer always finds a file.
 */
async function downloadDataFile(name, url, fallback) {
  const dest = path.join(LOCAL_ROOT, name);
  // Guarantee the file exists even when the remote isn't published yet, so the
  // adapter always finds every local file. Never clobber an existing one.
  const ensureFallback = async () => {
    if (!(await exists(dest))) {
      await fsp.writeFile(dest, JSON.stringify(fallback, null, 2));
      console.log(`fetch: wrote empty ${name} (${url} unavailable)`);
    }
  };
  try {
    const res = await fetch(url, { cache: "no-cache" });
    if (!res.ok) {
      const keep = (await exists(dest)) ? "keeping local copy" : "starting empty";
      console.log(`fetch: ${name} not published yet at ${url} (${res.status}) — ${keep}`);
      await ensureFallback();
      return;
    }
    const text = await res.text();
    const data = parseJSON(text, fallback);
    await fsp.writeFile(dest, JSON.stringify(data, null, 2));
    console.log(`fetch: wrote ${dest}`);
  } catch (e) {
    console.error(`fetch: ${name} download failed (continuing): ${e.message}`);
    await ensureFallback();
  }
}

/**
 * The events feed published by the previous deploy, kept at docs/public/events.jsonld so that calendar.js
 * can serve it again when this build cannot make a new one, and keep its dateModified when nothing changed.
 * Not a data file like the others: a 404 or an invalid body leaves NO file (never an empty one), and a
 * leftover local copy is removed first, so that what is there is exactly what is published.
 */
export async function downloadLastFeed(url, { fetchImpl = fetch, root = LOCAL_ROOT } = {}) {
  const dest = path.join(root, "events.jsonld");
  await fsp.rm(dest, { force: true });
  try {
    const res = await fetchImpl(url, { cache: "no-cache" });
    if (!res.ok) return console.log(`fetch: events.jsonld not published yet (${res.status}) — no previous copy`);
    const text = await res.text();
    const feed = JSON.parse(text);
    if (!Array.isArray(feed?.["@graph"])) return console.log("fetch: events.jsonld is not a JSON-LD graph — ignored");
    await fsp.writeFile(dest, text);
    console.log(`fetch: wrote ${dest}`);
  } catch (e) {
    console.error(`fetch: events.jsonld download failed (continuing): ${e.message}`);
  }
}

/**
 * Download the URL-history index published by the previous deploy (see urlIndex.js).
 *
 * Unlike the best-effort data files above, this one must NOT silently start empty:
 * the index only grows, so building from an empty one after a failed download would
 * permanently erase every remembered URL (and the redirects with it). So:
 *   - 404                      -> first build with this feature: start a fresh index
 *   - network error / 5xx /
 *     malformed body           -> retry, then throw (the build fails and can be re-run)
 * Set URL_INDEX_ALLOW_RESET=1 to deliberately start fresh (e.g. a new custom domain).
 */
export async function downloadUrlIndex(url, { fetchImpl = fetch, attempts = 3, delayMs = 1000, allowReset = process.env.URL_INDEX_ALLOW_RESET === "1" } = {}) {
  let lastError;
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetchImpl(url, { cache: "no-cache" });
      if (res.status === 404) {
        console.log(`fetch: ${INDEX_FILE} not published yet (404) — starting a fresh URL index`);
        return emptyIndex();
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseIndex(await res.text());
    } catch (e) {
      lastError = e;
      if (i < attempts) await new Promise((r) => setTimeout(r, delayMs * i));
    }
  }
  if (allowReset) {
    console.warn(`fetch: ${INDEX_FILE} unavailable (${lastError.message}) — URL_INDEX_ALLOW_RESET=1, starting fresh`);
    return emptyIndex();
  }
  throw new Error(`could not download ${INDEX_FILE} from ${url} (${lastError.message}). Refusing to build with an empty URL index, since that would drop all redirects. Re-run, or set URL_INDEX_ALLOW_RESET=1 to start fresh on purpose.`);
}

/**
 * Materialize the per-site data files that were previously re-downloaded inside
 * createFiles.js (translate.js dictionary, youtube.js videos, and the buildtime
 * cache). Only the fetch step calls this — createFiles simply reads the local
 * files below, which is the whole point of having a dedicated fetch step.
 */
export async function fetchDataFiles(slug, config) {
  const origin = siteOrigin(config, slug);
  // dictionary.json + buildtimecache.json + videos.json ride along in the site
  // build output (docs/public/ -> deployed site root)
  await downloadDataFile("dictionary.json", `${origin}/dictionary.json?t=${Date.now()}`, {});
  await downloadDataFile("buildtimecache.json", `${origin}/buildtimecache.json?t=${Date.now()}`, {});
  await downloadDataFile("videos.json", `${origin}/videos.json?t=${Date.now()}`, []);
  await downloadDataFile("instagram.json", `${origin}/instagram.json?t=${Date.now()}`, []);
  await downloadLastFeed(`${origin}/events.jsonld?t=${Date.now()}`);
  // URL history (old page URLs -> redirects). Strict: throws instead of starting empty.
  const urlIndex = await downloadUrlIndex(`${origin}/${INDEX_FILE}?t=${Date.now()}`);
  await fsp.writeFile(path.join(LOCAL_ROOT, INDEX_FILE), JSON.stringify(urlIndex, null, 2));
  console.log(`fetch: wrote ${path.join(LOCAL_ROOT, INDEX_FILE)} (${Object.keys(urlIndex.entries).length} pages)`);
  //await downloadDataFile("videos.json", `${DATA}/${slug}/videos.json`, []);

  // instagram.json points at self-hosted thumbnails (/instagram/<id>.<ext>) that
  // also ride along in the deployed site. Pull them back into docs/public/ so
  // instagram.js only has to download images for genuinely new posts.
  try {
    const items = parseJSON(await fsp.readFile(path.join(LOCAL_ROOT, "instagram.json"), "utf8"), []);
    await restoreInstagramImages(origin, items, { root: LOCAL_ROOT });
  } catch (e) {
    console.error(`fetch: instagram images restore failed (continuing): ${e.message}`);
  }
}

// --- CLI ------------------------------------------------------------------

async function main() {
  const [slugArg] = process.argv.slice(2);
  const slug = slugArg || process.env.SITE_SLUG;
  if (!slug) {
    console.error("usage: node fetch.js <slug>   (or set SITE_SLUG)");
    console.error(`       DATA=${DATA}  LOCAL_ROOT=${LOCAL_ROOT}`);
    process.exit(1);
  }
  try {
    const config = await fetchConfig(slug);
    await fetchDataFiles(slug, config);
    console.log(`fetch: ok — title="${config.title}" pages=${(config.pages?.list || []).length}`);
  } catch (err) {
    console.error(`fetch failed:`, err.message);
    process.exit(1);
  }
}

const nodePath = path.resolve(process.argv[1]);
const modulePath = fileURLToPath(import.meta.url);
if (nodePath === modulePath) {
  main();
}
