import { describe, it, expect } from "vitest";
import { previewConfig, previewCalendar, previewPageFor, previewNav } from "../../docs/.vitepress/previewSource.js";
import { buildEvents } from "../../docs/.vitepress/calendar-core.js";
import { eventContent, placeContent } from "../../docs/.vitepress/generatedPages.js";
import { createNaming } from "../../docs/.vitepress/naming.js";

const config = {
  info: { places: [{ id: "p1", name: "San Miguel", geo: "42.8, -1.6", sections: [{ type: "text", html: "Hola" }] }] },
  "event-types": { list: [{ id: "camp", label: "Campamentos", defaults: { location: "p1", sections: [{ type: "text", html: "Normas" }] } }] },
  calendar: { events: { list: [{ id: "e1", type: "camp", title: "Verano", date: ["2000-07-01"], notes: "Ven" }] } },
};
const ctx = { config, THEME: {} };
const blocks = (page) => page.sections.map((s) => s._block || s.type);

describe("previewPageFor", () => {
  it("injects the build's sections into a place", () => {
    const page = previewPageFor({ kind: "place" }, config.info.places[0], ctx);
    expect(page.sections).toEqual(placeContent(config.info.places[0], {}).sections);
    expect(blocks(page)).toEqual(expect.arrayContaining(["calendar", "text", "map"]));
  });

  it("builds an event page with the group's defaults, matching the build", () => {
    const raw = config.calendar.events.list[0];
    const page = previewPageFor({ kind: "event" }, raw, ctx);
    const [built] = buildEvents(config, new Date(0));
    expect(page.sections).toEqual(eventContent(built, {}).sections);
    expect(page.sections.some((s) => s.html === "Normas")).toBe(true);
  });

  it("previews type pages and type defaults", () => {
    expect(blocks(previewPageFor({ kind: "type" }, config["event-types"].list[0], ctx))).toContain("overview");
    const sample = previewPageFor({ kind: "type-defaults", typeId: "camp" }, {}, ctx);
    expect(sample.title).toBe("Campamentos");
    expect(sample.sections.some((s) => s.html === "Normas")).toBe(true);
  });

  it("leaves authored pages alone", () => {
    const page = { sections: [] };
    expect(previewPageFor({ kind: "page" }, page, ctx)).toBe(page);
    expect(previewPageFor(undefined, page, ctx)).toBe(page);
  });
});

describe("preview data", () => {
  it("keeps the published media base", () => {
    expect(previewConfig({ _media: { base: "x" }, info: { title: "T" } }, { info: {} })).toMatchObject({ _media: { base: "x" }, info: { title: "T" } });
  });

  it("keeps imported events and drops stale native ones", () => {
    const calendar = previewCalendar({ calendar: { events: { list: [{ id: "a", title: "New", rrule: ["FREQ=WEEKLY;BYDAY=SU"] }] } } }, [
      { id: "a", title: "Old" },
      { title: "Imported", dates: [], times: [], byday: [], locations: [] },
    ]);
    expect(calendar.map((ev) => ev.title).sort()).toEqual(["Imported", "New"]);
  });
});

describe("previewNav", () => {
  const navCtx = (extra = {}) => {
    const cfg = { ...config, pages: { list: [{ id: "h", title: "Portada", sections: [] }, { id: "c", title: "Contacto", sections: [] }] }, ...extra };
    return { config: cfg, calendar: buildEvents(cfg, new Date(0)), THEME: {}, NAMING: createNaming({ languages: ["Español:es"], dictionary: {} }), dictionary: {} };
  };

  it("lists new pages and places like the build does", () => {
    const nav = previewNav(navCtx())["Español:es"];
    expect(nav.map((i) => i.text)).toEqual(["Portada", "Contacto", "Parroquias"]);
    expect(nav[2].items[0]).toMatchObject({ text: "San Miguel", link: "/san-miguel" });
  });

  it("follows a manual menu", () => {
    const nav = previewNav(navCtx({ nav: [{ title: "Info", links: ["c"] }] }))["Español:es"];
    expect(nav).toEqual([{ text: "Info", items: [{ text: "Contacto", link: "/contacto" }] }]);
  });
});

describe("sign-up form", () => {
  it("appears on the preview of an event that has it", () => {
    const raw = { ...config.calendar.events.list[0], registration: true };
    expect(previewPageFor({ kind: "event" }, raw, ctx).registration.events[0].id).toBe("e1");
  });
});
