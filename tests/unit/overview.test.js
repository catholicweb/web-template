import { describe, it, expect } from "vitest";
import { autocomplete, finalize } from "../../docs/.vitepress/pageBuilder.js";
import { buildEvents } from "../../docs/.vitepress/calendar-core.js";

const config = {
  "event-types": { list: [{ id: "cat", defaults: { notes: "Texto del grupo" } }] },
  calendar: { events: { list: [
    { type: "cat", title: "Primero", notes: "**Hola**" },
    { type: "cat", title: "Pasado", date: "2000-01-01", notes: "Viejo" },
    { type: "cat", title: "Sin contenido" },
  ] } },
};

describe("group overview block", () => {
  it("lists upcoming events with their own content, rendered", async () => {
    const calendar = buildEvents(config);
    const ctx = { config: {}, THEME: {}, CFG: {}, calendar, videos: [], instagram: [], dictionary: {}, resolveMedia: (x) => x, deps: {} };
    const fm = { title: "Grupo", sections: [{ _block: "overview", filter: '"type":"cat"' }] };
    await autocomplete(fm, [], ctx);
    const out = await finalize(fm, "Español:es", ctx);
    const { items } = out.sections[0];
    expect(items.map((i) => i.title)).toEqual(["Primero"]);
    expect(items[0].sections[0].html).toContain("<strong>Hola</strong>");
  });
});
