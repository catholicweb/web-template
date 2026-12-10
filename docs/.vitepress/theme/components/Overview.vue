<!-- Group overview: the content of each upcoming event of a group, collapsed under its title. -->
<template>
  <div class="max-w-3xl w-full mx-auto px-4 py-8">
    <details v-for="item in block.items" :key="item.title" class="group border-b border-gray-300">
      <summary class="flex items-center justify-between gap-4 py-4 cursor-pointer list-none">
        <span>
          <span class="block text-xl font-bold">{{ item.title }}</span>
          <span class="block text-sm opacity-70">{{ info(item) }}</span>
        </span>
        <span aria-hidden="true" class="text-2xl transition-transform group-open:rotate-45">+</span>
      </summary>
      <template v-for="(section, i) in item.sections" :key="i">
        <section v-if="!section.tags?.includes('hidden')">
          <h3 v-if="section.title" class="text-xl font-bold text-center mt-6 mb-2">{{ section.title }}</h3>
          <component :is="blockComponent(section._block)" :block="section" />
        </section>
      </template>
      <p v-if="item.link" class="text-right pb-4">
        <a :href="href(item.link)" class="underline">{{ item.title }} →</a>
      </p>
    </details>
  </div>
</template>

<script setup>
import { useData } from "vitepress";
import components from "./index.js";
import { getCode } from "../../utils.js";

defineProps({ block: { type: Object, required: true } });
const { frontmatter, localeIndex } = useData();

const blockComponent = (name = "gallery") => components[name.split("-")[0].replace(/^\w/, (s) => s.toUpperCase())] || components.Gallery;

// Event links are language-neutral: add the language prefix (same rule as EventCards.vue).
function href(link) {
  const idx = localeIndex.value;
  return !idx || idx === "root" || idx === "index" ? link : "/" + idx + link;
}

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
// "12 de enero · lunes · 18:00 · Leitza", in the page's language
function info({ dates = [], byday = [], times = [], locations = [] }) {
  const code = getCode(frontmatter.value.lang);
  const format = (date, options) => new Intl.DateTimeFormat(code, { ...options, timeZone: "UTC" }).format(date);
  const when = dates.length
    ? dates.map((d) => format(new Date(d), { day: "numeric", month: "long" }))
    : byday.map((d) => format(new Date(Date.UTC(2023, 0, 1 + DAYS.indexOf(d.slice(-2)))), { weekday: "long" }));
  return [when.join(", "), times.join(", "), locations.join(", ")].filter(Boolean).join(" · ");
}
</script>
