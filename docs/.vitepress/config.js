import { defineConfig } from "vitepress";
import { VitePWA } from "vite-plugin-pwa";

import { read } from "./node_utils.js";
import { getJSONLD } from "./seo.js";

import { generateNav, locales } from "./navBar.js";
import { getFontCSS } from "./css.js";


import { oklchToHex } from "./utils.js";
import { resolveTheme } from "./themeBuilder.js";


const config = read("./docs/public/config.json");
const DATA = (process.env.PARROQUIA_DATA || "https://data.parroquia.app").replace(/\/$/, "");
// Languages may live at config.pages.languages (editor schema) or top-level (legacy/flat).
const languages = config.languages ?? config.pages?.languages ?? [];
// Trusted per-site data base — set by SITE_SLUG / config._media.base in fetch.js.
const DATA_BASE = config._media?.base || `${DATA}/${process.env.SITE_SLUG || ""}`;
// Same formula as the CSS: --color-accent: oklch(64% 0.2 var(--accent-hue))
const hue = Number(config.theme?.accentHue);
const ACCENT = Number.isFinite(hue)
  ? oklchToHex(0.64, 0.2 * resolveTheme(config.theme).accentChroma, hue) // chroma follows theme.accentChroma / vibe
  : config.theme?.accentColor || "#ffffff"; // legacy fallback

// themeConfig is serialized into every page, so only pass the keys the browser reads
// (the full config also carries all pages and events).
const { info, theme, languages: siteLanguages, description, collaborators } = config;
const clientConfig = { info, theme, languages: siteLanguages, description, collaborators };

export default defineConfig(async () => {
  const { preloads } = await getFontCSS(config.theme ?? {});
  return {
    head: [
      // Images come from the data host: open the connection early (CORS, like the <img> tags).
      ["link", { rel: "preconnect", href: new URL(DATA_BASE).origin, crossorigin: "" }],
      // css preloads (fonts)
      ...preloads,
      // Mass / adoration / confession times as JSON-LD (docs/EVENTS_FEED.md)
      ["link", { rel: "alternate", type: "application/ld+json", href: "/events.jsonld" }],
      // Manifest and icons
      ["link", { rel: "icon", href: "/favicon.ico", type: "image/x-icon" }],
      ["link", { rel: "icon", href: `/favicon.png`, type: "image/png" }],
      ["link", { rel: "manifest", href: "/manifest.webmanifest" }],
      ["link", { rel: "apple-touch-icon", href: `/apple-touch-icon.png` }],
      // iOS / PWA installability
      ["meta", { name: "mobile-web-app-capable", content: "yes" }],
      ["meta", { name: "apple-mobile-web-app-status-bar-style", content: "default" }],
      ["meta", { name: "theme-color", content: ACCENT }],
      ["meta", { name: "color-scheme", content: "light" }],
      ["meta", { name: "viewport", content: "width=device-width, initial-scale=1" }],
    ],
    locales: locales(languages),
    title: config.info?.title,
    cleanUrls: true,
    description: config.info?.description,
    themeConfig: {
      nav: await generateNav(config),
      config: clientConfig,
    },
    sitemap: {
      hostname: config.dev?.siteurl,
      // Keep the synthetic 404 pages out of sitemap.xml — they're error handlers, not content.
      transformItems: (items) => items.filter((i) => !String(i.url).endsWith("/404")),
    },
    // The generated summary (summary.js) is the page's meta description; the page's own
    // `description` stays what it was (cards read it) and is used when there is no summary.
    transformPageData(pageData) {
      const summary = pageData.frontmatter?.metaDescription;
      if (summary) pageData.description = summary;
    },
    async transformHead({ pageData }) {
      const path = pageData.relativePath
        .replace(/\.md$/, "")
        .replace(/\.html$/, "")
        .replace(/index$/, "");
      const head = getJSONLD(pageData.frontmatter, config, path);
      return head;
    },
    vite: {
      define: {
        __DATA_BASE__: JSON.stringify(DATA_BASE),
        __FIREBASE_CONFIG__: JSON.stringify({
          apiKey: "AIzaSyB-9L1B9tIRCh5o56gwIfBtTfLUqy8N_ko",
          projectId: "parroquia-app-472de",
          appId: "1:491549452980:web:dcc9552d8898ffea7505e1",
          messagingSenderId: "491549452980",
          vapidKey: "BOcuxWAzE5H5CTFDouJrXuR0ukMidIVSJ75uPXxyJ0fJ6U1nxeIeZsOrMXxoD1xE59XMPetaFvbzaSErTYa33u4",
        }),
        __FCM_TOPIC__: JSON.stringify(process.env.SITE_SLUG || ""),
        __FCM_TOKEN_ENDPOINT__: JSON.stringify("https://api.parroquia.app/api/fcm/token"),
        // Event sign-up form (theme/components/Register.vue). The Turnstile site key is public by design;
        // the secret lives only in config-api.
        __REGISTRATION__: JSON.stringify({
          endpoint: "https://api.parroquia.app/api/register",
          sitekey: "0x4AAAAAAF5rFbcV8KMfijyP",
          site: process.env.SITE_SLUG || "",
        }),
      },
      plugins: [
        VitePWA({
          strategies: "injectManifest",
          // SW source file: docs/.vitepress/sw.js  (srcDir is relative to Vite root = docs/)
          srcDir: ".vitepress",
          filename: "sw.js",
          manifest: {
            name: config.info.title || "Parroquia",
            short_name: config.info.title || "Parroquia",
            description: config.info.description || "",
            start_url: "/",
            display: "standalone",
            background_color: ACCENT,
            theme_color: ACCENT,
            icons: [
              { src: `/icon-192.png`, sizes: "192x192", type: "image/png" },
              { src: `/icon-512.png`, sizes: "512x512", type: "image/png" },
              { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
              { src: `/apple-touch-icon.png`, sizes: "180x180", type: "image/png" },
            ],
          },
          // Show update banner (PWA.vue uses useRegisterSW to detect the needRefresh signal)
          registerType: "prompt",
          devOptions: { enabled: false },
          injectRegister: false,
          injectManifest: {
            // Precache built JS/CSS/HTML and common static assets
            globPatterns: ["**/*.{js,css,png,svg,ico,woff2,woff}","**/404.html"],
            // Don't download every theme's font and unused logos on first visit.
            // Fonts in use are still cached at runtime (sw.js, /assets/ route).
            globIgnores: ["**/node_modules/**/*", "**/*.woff2", "**/fcbh-logo-*.png"],
          },
        }),
      ],
    },
  };
});
