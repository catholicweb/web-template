// What the editor's live preview overrides. Empty for regular visitors (and during SSR).
import { computed, shallowRef } from "vue";
import { useData } from "vitepress";

export const preview = shallowRef({}); // { theme, config, nav }

// Site config and menu: the previewed ones when the editor sent them, else the published.
export function useSite() {
  const { theme } = useData();
  const config = computed(() => {
    const base = preview.value.config ?? theme.value?.config ?? {};
    return preview.value.theme ? { ...base, theme: preview.value.theme } : base;
  });
  const nav = computed(() => preview.value.nav ?? theme.value?.nav ?? {});
  return { config, nav };
}
