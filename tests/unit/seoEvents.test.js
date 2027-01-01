import { describe, it, expect } from "vitest";
import { getJSONLD, toIsoWithOffset, parseGeo } from "../../docs/.vitepress/seo.js";
import { descriptionFromSections, addMeta } from "../../docs/.vitepress/pageBuilder.js";
import { TYPE_URIS } from "../../docs/.vitepress/schemaShared.js";
import { TYPE_URIS as FEED_TYPE_URIS } from "../../docs/.vitepress/eventsFeed.js";

const config = {
  dev: { siteurl: "https://test.parroquia.app" },
  info: { title: "Parroquia", description: "desc", places: [{ id: "p1", name: "Leitza", geo: "42.9,-1.9", address: "Calle 1, Leitza" }] },
};
const graph = (fm, path) => JSON.parse(getJSONLD(fm, config, path)[0][2])["@graph"];

describe("toIsoWithOffset", () => {
  it("uses the Madrid offset (summer / winter / all-day)", () => {
    expect(toIsoWithOffset("2027-07-20", "10:00")).toBe("2027-07-20T10:00:00+02:00");
    expect(toIsoWithOffset("2027-01-10", "9:30")).toBe("2027-01-10T09:30:00+01:00");
    expect(toIsoWithOffset("2027-07-20", null)).toBe("2027-07-20");
  });
  it("parseGeo rejects junk", () => {
    expect(parseGeo("42.8, -1.5")).toEqual({ latitude: 42.8, longitude: -1.5 });
    expect(parseGeo("")).toBeNull();
    expect(parseGeo("42")).toBeNull();
  });
});

describe("event page JSON-LD", () => {
  const ev = { title: "Campamento", type: "camp", dates: ["2027-07-20"], times: ["10:00"], byday: [], byweek: [], notes: ["Nota"], images: ["https://x/i.webp"], locations: ["Leitza"], place: { name: "Leitza", geo: "42.9,-1.9", address: "Calle 1, Leitza" } };
  it("emits a full Event with inline location, offset, page url and main entity", () => {
    const g = graph({ title: "Campamento", description: "Texto", lang: "Español:es", seo: { event: ev } }, "campamento-2027-07-20");
    const e = g.find((n) => n["@type"] === "Event");
    expect(e.startDate).toBe("2027-07-20T10:00:00+02:00");
    expect(e.url).toBe("https://test.parroquia.app/campamento-2027-07-20");
    expect(e.description).toBe("Texto");
    expect(e.eventAttendanceMode).toContain("Offline");
    // Every listed place is a church: a full CatholicChurch node inside the Event (Google needs name + address there).
    expect(e.location[0]).toMatchObject({ "@type": "CatholicChurch", name: "Leitza", geo: { latitude: 42.9, longitude: -1.9 } });
    expect(e.location[0].address.streetAddress).toBe("Calle 1, Leitza");
    const page = g.find((n) => n["@type"] === "WebPage");
    expect(page.mainEntity).toEqual({ "@id": e["@id"] });
    expect(page.inLanguage).toBe("es");
  });
  it("recurring event gets a Schedule and upcoming occurrences", () => {
    const g = graph({ seo: { event: { ...ev, dates: [], byday: ["SA"], type: "mass" } } }, "misa");
    expect(g.some((n) => n["@type"] === "Schedule")).toBe(true);
    expect(g.filter((n) => n["@type"] === "Event").length).toBeGreaterThan(3);
  });
});

describe("place page JSON-LD", () => {
  it("emits a church with geo even without a map block, and de-dupes the map block", () => {
    const fm = { title: "Leitza", seo: { place: { name: "Leitza", geo: "42.9,-1.9", address: "Calle 1" } }, sections: [{ _block: "map", geo: "42.9,-1.9", name: "Leitza" }] };
    const g = graph(fm, "leitza");
    const church = g.find((n) => n["@type"] === "CatholicChurch");
    expect(church.geo).toMatchObject({ latitude: 42.9, longitude: -1.9 });
    expect(g.filter((n) => n["@type"] === "Place")).toHaveLength(0);
  });
});

describe("event locations", () => {
  const day = (offset) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
  const base = { title: "Taller", type: "camp", dates: [day(10)], times: ["10:00"], byday: [], byweek: [] };

  it("a listed place is a full church (full name, parsed address, geo, map links, Google place id); free text stays a Place", () => {
    const place = { name: "Leitza", fullName: "Parroquia de San Saturnino (Leitza)", geo: "42.9,-1.9", address: "Calle 1, 31001 Leitza, Navarra, España", googlePlaceId: "abc" };
    const g = graph({ seo: { event: { ...base, locations: ["Leitza", "Otro sitio"], place } } }, "taller");
    const [church, free] = g.find((n) => n["@type"] === "Event").location;
    expect(church).toMatchObject({ "@type": "CatholicChurch", name: "Parroquia de San Saturnino (Leitza)" });
    expect(church.address).toMatchObject({ postalCode: "31001", addressLocality: "Leitza", streetAddress: "Calle 1" });
    expect(church.identifier).toEqual({ "@type": "PropertyValue", propertyID: "googlePlaceId", value: "abc" });
    expect(church.hasMap[0]).toContain("query_place_id=abc");
    expect(free).toMatchObject({ "@type": "Place", name: "Otro sitio" });
  });

  it("page and feed share one Wikidata table; every type gets its item and only timed types an endDate", () => {
    expect(FEED_TYPE_URIS).toBe(TYPE_URIS);
    const mk = (type, title) => ({ ...base, title, type });
    const g = graph({ seo: { events: [mk("mass", "Misa"), mk("adoration", "Adoración"), mk("catequesis", "Catequesis")] } }, "tipo");
    const byName = (n) => g.find((x) => x["@type"] === "Event" && x.name === n);
    expect(byName("Misa")).toMatchObject({ additionalType: TYPE_URIS.mass });
    expect(byName("Misa").endDate).toBeDefined();
    expect(byName("Adoración").additionalType).toBe(TYPE_URIS.adoration);
    expect(byName("Adoración").endDate).toBeUndefined();
    expect(byName("Catequesis").additionalType).toBeUndefined();
  });

  it("drops explicit dates that are already past", () => {
    const g = graph({ seo: { event: { ...base, dates: [day(-10), day(10)] } } }, "taller");
    const starts = g.filter((n) => n["@type"] === "Event").map((n) => n.startDate.slice(0, 10));
    expect(starts).toEqual([day(10)]);
  });
});

describe("place page: related places and events", () => {
  const day = (offset) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
  const main = { id: "b", name: "Bera", geo: "43.28,-1.68", address: "Plaza 1, 31780 Bera" };
  const rosario = { id: "r", name: "Nuestra Señora del Rosario (Bera)", fullName: "Ermita Nuestra Señora del Rosario (Bera)", geo: "43.29,-1.67", address: "Camino 2, Bera" };
  const misa = { title: "Misa", type: "mass", dates: [], times: ["10:00"], byday: ["SU"], byweek: [], locations: ["Bera"] };
  const catequesis = { title: "Catequesis", type: "catequesis", dates: [day(-5), day(5)], times: ["17:00"], byday: [], byweek: [], locations: ["Nuestra Señora del Rosario (Bera)"] };
  const fm = { title: "Bera", seo: { place: main, places: [rosario], placeEvents: [misa, catequesis] } };
  // As in a real build, config.info.places lists every place (events resolve their locations there).
  const cfg = { ...config, info: { ...config.info, places: [main, rosario] } };
  const graph = (f, path) => JSON.parse(getJSONLD(f, cfg, path)[0][2])["@graph"];

  it("embeds the main place, its secondary places and the events held at any of them", () => {
    const g = graph(fm, "bera");
    const churches = g.filter((n) => n["@type"] === "CatholicChurch");
    expect(churches.map((c) => c.name)).toEqual(["Bera", "Ermita Nuestra Señora del Rosario (Bera)"]);
    expect(churches[0]["@id"]).toBe("https://test.parroquia.app/bera");
    expect(churches[1]["@id"]).toContain("#place-");
    expect(g.find((n) => n["@type"] === "WebPage").mainEntity).toEqual({ "@id": churches[0]["@id"] });
    expect(g.filter((n) => n["@type"] === "Schedule")).toHaveLength(1); // only the recurring event
    const events = g.filter((n) => n["@type"] === "Event");
    expect(events.filter((e) => e.name === "Misa")).toHaveLength(3); // next 3 dates of a recurring event
    expect(events.filter((e) => e.name === "Misa").every((e) => e.additionalType === TYPE_URIS.mass)).toBe(true);
    const cat = events.filter((e) => e.name === "Catequesis"); // events outside the feed types are kept; the past date is not
    expect(cat).toHaveLength(1);
    expect(cat[0].startDate.slice(0, 10)).toBe(day(5));
    expect(cat[0].additionalType).toBeUndefined();
    expect(cat[0].location[0].name).toBe("Ermita Nuestra Señora del Rosario (Bera)");
  });

  it("gives places that share a name different ids and keeps every node id unique", () => {
    const twin = { ...rosario, id: "r2", geo: "43.30,-1.66" };
    const g = graph({ ...fm, seo: { ...fm.seo, places: [rosario, twin] } }, "bera");
    const ids = g.map((n) => n["@id"]).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    expect(g.filter((n) => n["@type"] === "CatholicChurch")).toHaveLength(3);
  });

  it("a place page without related places or events only has its own church", () => {
    const g = graph({ title: "Bera", seo: { place: main } }, "bera");
    expect(g.filter((n) => n["@type"] === "CatholicChurch")).toHaveLength(1);
    expect(g.some((n) => n["@type"] === "Event" || n["@type"] === "Schedule")).toBe(false);
  });
});

describe("home", () => {
  it("emits the full Organization and WebSite", () => {
    const g = graph({}, "");
    expect(g.find((n) => n["@type"] === "Organization").logo).toContain("icon-512.png");
    expect(g.some((n) => n["@type"] === "WebSite")).toBe(true);
  });
});

describe("descriptionFromSections", () => {
  it("uses the start of the first text block, stripped of markdown", () => {
    const d = descriptionFromSections([{ type: "map" }, { html: "**Hola** [mundo](http://x) " + "palabra ".repeat(40) }]);
    expect(d.startsWith("Hola mundo palabra")).toBe(true);
    expect(d.length).toBeLessThanOrEqual(160);
    expect(d.endsWith("…")).toBe(true);
  });
  it("skips hidden blocks and returns '' when there is no text", () => {
    expect(descriptionFromSections([{ html: "x", tags: ["hidden"] }, { type: "map" }])).toBe("");
  });
});

describe("addMeta", () => {
  it("adds canonical, og:url and both hreflang entries for the first language", () => {
    const fm = { title: "T", lang: "Español:es", equiv: [{ lang: "Español:es", href: "/foo" }, { lang: "Euskara:eu", href: "/eu/foo" }] };
    addMeta(fm, { CFG: { siteurl: "https://s.app/", title: "S" }, resolveMedia: (u) => u });
    expect(fm.head).toContainEqual(["link", { rel: "canonical", href: "https://s.app/foo" }]);
    expect(fm.head.filter((h) => h[1].hreflang).map((h) => h[1].hreflang)).toEqual(["x-default", "es", "eu"]);
  });
});
