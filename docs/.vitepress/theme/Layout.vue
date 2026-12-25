<!-- .vitepress/theme/Layout.vue -->
<template>
  <div class="min-h-screen flex flex-col max-w-screen clip-x">
    <!-- Navbar Component -->
    <component :is="components.Navbar" />

    <!-- Main Content - Block System -->
    <main class="flex-1 flex flex-wrap" v-if="sections">
      <template v-for="(section, index) in sections" :key="section.title ? slugify(section.title) : index">
        <section :class="getSectionClasses(section.tags)" v-if="!section.tags?.includes('hidden')">
          <div v-if="section.title && section._block != 'hero'" class="text-center mt-12 mb-4 container mx-auto">
            <h2 :id="slugify(section.title)" class="text-3xl font-bold">{{ section.title }}</h2>
          </div>
          <component :is="getBlockComponent(section._block)" :block="section" />
        </section>
      </template>
    </main>

    <!-- 404 Fallback -->
    <NotFound v-else-if="page.isNotFound" class="flex-1" />

    <!-- Footer Component -->
    <component :is="components.Footer" />

    <!-- PWA Component -->
    <ClientOnly><component :is="components.PWA" /></ClientOnly>
    <!-- Event sign-up form (only renders on pages with frontmatter.registration, or for ?edit links) -->
    <ClientOnly><component :is="components.Register" /></ClientOnly>
    <!-- Printable event poster: only for ?print on event / event-type pages; loaded on demand -->
    <PosterMode v-if="posterOpen" @close="posterOpen = false" />
  </div>
</template>

<script setup>
import { ref, computed, markRaw, onMounted, defineAsyncComponent } from "vue";
import { useData, useRoute, withBase } from "vitepress";
import components from "./components";
import { slugify, getSectionClasses } from "./../utils.js";
import NotFound from "./components/NotFound.vue";
import { preview } from "./previewState.js";

const { page, frontmatter } = useData();

// Poster print mode (`?print`): its code is a separate chunk that regular visitors never download.
const PosterMode = defineAsyncComponent(() => import("./poster/PosterMode.vue"));
const posterOpen = ref(false);
onMounted(() => {
  const seo = frontmatter.value?.seo;
  posterOpen.value = new URLSearchParams(location.search).has("print") && !!(seo?.event || seo?.events?.length || frontmatter.value?.sections?.length);
});

const sections = computed(() => frontmatter.value.sections || null);

// Live preview: swap the loaded page's frontmatter for the previewed one. Everything that
// reads it (hero, FAQ, sign-up form, labels...) follows, through VitePress's own useData().
const route = useRoute();
let loaded = null; // the frontmatter the iframe came with
function showPreview(meta) {
  loaded ??= route.data.frontmatter;
  // `events` (header event cards) is only computed for some themes: else keep the site's.
  route.data = markRaw({ ...route.data, isNotFound: false, frontmatter: { events: loaded.events, ...meta } });
}

function getBlockComponent(block = "gallery") {
  const name = block.split("-")[0].replace(/(^\w)/g, (s) => s.toUpperCase());
  return components[name] || components["Gallery"];
}

const isDev = import.meta.env?.DEV ?? false;

// ---- Live page preview -------------------------------------------------------
// The editor posts a raw page ({ sections, ... }) and, optionally, its unsaved
// `config` and a `lang`. We run the SAME transforms as the build (pageBuilder.js:
// autocomplete + finalize) so what you preview matches what gets generated.
// Everything is imported dynamically so regular visitors never download it.

// Data the build normally gets from disk. Fetched once from the published site.
let staticsPromise = null;
function loadStatics() {
  return (staticsPromise ??= (async () => {
    const get = (file, fallback) =>
      fetch(withBase("/" + file))
        .then((r) => (r.ok ? r.json() : fallback))
        .catch(() => fallback);
    const [config, calendar, videos, instagram, dictionary] = await Promise.all([
      get("config.json", {}),
      get("calendar.json", []),
      get("videos.json", []),
      get("instagram.json", []),
      get("dictionary.json", {}),
    ]);
    return { config, calendar, videos, instagram, dictionary };
  })());
}

// With an editor-supplied config, unsaved events / places / groups show up (previewSource.js).
async function buildPreviewContext(editorConfig) {
  const [statics, { createContext }, source] = await Promise.all([
    loadStatics(),
    import("../pageBuilder.js"),
    import("../previewSource.js"),
  ]);
  const config = editorConfig ? source.previewConfig(statics.config, editorConfig) : statics.config;
  const calendar = editorConfig ? source.previewCalendar(config, statics.calendar) : statics.calendar;
  // The theme also drives content (header events, default hero image): use the unsaved one.
  // `image` keeps the published fallback that fetch.js fills in.
  const theme = preview.value.theme;
  const ctx = createContext({
    config: theme ? { ...config, theme: { ...theme, image: theme.image || config.theme?.image } } : config,
    calendar,
    videos: statics.videos,
    instagram: statics.instagram,
    dictionary: statics.dictionary,
  });
  // `site`: the unsaved config, for the navbar / footer / blocks (only when the editor sent one).
  return { ...ctx, site: editorConfig ? config : undefined };
}

let previewSeq = 0; // drop results of superseded (slow) previews
let lastPageMessage = null; // re-rendered when the theme changes

async function previewPage(message) {
  const my = ++previewSeq;
  lastPageMessage = message;
  let page = structuredClone(message.pages); // the pipeline must not mutate what we may re-run
  try {
    // `source` ({ kind, typeId, config }) is sent by the editor; older editors send neither.
    const [ctx, pb, { previewPageFor, previewNav }] = await Promise.all([
      buildPreviewContext(message.source?.config ?? message.config),
      import("../pageBuilder.js"),
      import("../previewSource.js"),
    ]);
    // Places, groups and events: add the sections the build injects.
    page = previewPageFor(message.source, page, ctx);
    const langs = ctx.NAMING.TARGET_LANGS;
    const lang = langs.find((l) => l === message.lang || l.split(":")[1] === message.lang) ?? langs[0];

    const data = pb.prepare(page);
    await pb.autocomplete(data, ctx.pages, ctx);
    const out = await pb.finalize(data, lang, ctx);
    if (my !== previewSeq) return;
    showPreview(out);
    if (ctx.site) preview.value = { ...preview.value, config: ctx.site, nav: previewNav(ctx) };
  } catch (e) {
    // Never leave the preview blank: fall back to the raw sections.
    console.error("Preview processing failed, showing raw sections:", e);
    if (my === previewSeq) showPreview(page);
  }
}

onMounted(() => {
  if (typeof window === 'undefined') return;
  const handler = async (event) => {
    const isLocalhost = event.origin.includes("localhost");
    if (event.origin !== "https://editor.parroquia.app" && !(isDev && isLocalhost)) return;
    if (!event.data) return;

    try {
      if (event.data.theme) {
        preview.value = { ...preview.value, theme: event.data.theme };
        // The browser ignores Tailwind's `@theme`: expose those variables as plain :root ones.
        const { generateThemeCSS } = await import("../themeBuilder.js");
        const css = generateThemeCSS(event.data.theme).replace(/^@theme\s*\{/m, ":root {");
        const existing = document.querySelector('link[href*="style.css"]');
        if (existing) existing.remove();
        let style = document.getElementById('theme-preview');
        if (!style) {
          style = document.createElement('style');
          style.id = 'theme-preview';
          document.head.appendChild(style);
        }
        style.textContent = css;
        if (lastPageMessage) previewPage(lastPageMessage);

      } else if (event.data.pages) {
        previewPage(event.data);
      }
    } catch (e) {
      console.error('Preview failed:', e);
    }
  };

  window.addEventListener('message', handler);
});
</script>
