import { describe, it, expect } from "vitest";
import { sectionFilter, applyEventFilter, eventCardsFor } from "../../docs/.vitepress/eventPages.js";
import { selectPlaces } from "../../docs/.vitepress/pageBuilder.js";

const events = [
  { title: "Misa", type: "mass", byday: ["SU"], dates: [] },
  { title: "Curso", type: "course", byday: [], dates: ["2030-01-01"] },
  { title: "Coro", type: "choir", byday: ["MO"], dates: [] },
];
const titles = (section) => events.filter((e) => applyEventFilter(e, sectionFilter(section))).map((e) => e.title);

describe("sectionFilter", () => {
  it("keeps the old filter untouched when no new field is set", () => {
    expect(sectionFilter({ filter: "!mass", when: "all", nextMonth: false, eventsToShow: [] })).toBe("!mass");
  });
  it("selects, excludes and narrows by time", () => {
    expect(titles({ eventsToShow: ["mass", "course"] })).toEqual(["Misa", "Curso"]);
    expect(titles({ eventsToShow: ["mass"], excludeSelected: true })).toEqual(["Curso", "Coro"]);
    expect(titles({ when: "recurring" })).toEqual(["Misa", "Coro"]);
    expect(titles({ when: "single" })).toEqual(["Curso"]);
    expect(titles({ eventsToShow: ["mass", "course"], nextMonth: true })).toEqual(["Misa"]);
    expect(titles({ filter: "!mass", when: "recurring" })).toEqual(["Coro"]);
  });
  it("applies the same options to event cards", () => {
    const cards = eventCardsFor({ eventsToShow: ["mass"], excludeSelected: true, when: "recurring", calendar: events, config: {} });
    expect(cards.map((c) => c.title)).toEqual(["Coro"]);
  });
});

describe("selectPlaces", () => {
  const places = [{ id: "a", name: "Ermita", geo: "42.1, -1.6" }, { id: "b", name: "Salón" }];
  it("turns place ids into markers and ignores places without coordinates", () => {
    const section = { places: ["a", "b"], geo: "0, 0" };
    selectPlaces(section, places);
    expect(section.markers.map((m) => m.name)).toEqual(["Ermita"]);
    expect(section.geo).toBe("42.1, -1.6");
  });
  it("leaves a section without places alone", () => {
    const section = { geo: "1, 2" };
    selectPlaces(section, places);
    expect(section).toEqual({ geo: "1, 2" });
  });
});
