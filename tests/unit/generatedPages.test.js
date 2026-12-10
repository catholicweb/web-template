import { describe, it, expect } from "vitest";
import { generatedPage } from "../../docs/.vitepress/generatedPages.js";

const scope = { filter: "location:Doneztebe" };
const kinds = (page) => page.sections.map((s) => s._block ?? s.type);

describe("generatedPage", () => {
  it("orders calendar, intro, gallery, custom content and map", () => {
    const page = generatedPage({ theme: {}, scope, text: "Hola", images: ["a.webp", "b.webp"], sections: [{ type: "faq" }], map: { geo: "42.8, -1.6" } });
    expect(kinds(page)).toEqual(["calendar", "text", "gallery", "faq", "map"]);
    expect(page.image).toBe("a.webp");
  });

  it("skips the calendar with header events, the gallery with one image and the map without coordinates", () => {
    const page = generatedPage({ theme: { navStyle: ["showEvents"] }, scope, images: ["a.webp"], map: { geo: "" } });
    expect(page.sections).toEqual([]);
    expect(page.eventScope).toEqual(scope);
  });

  it("adds the group overview before the map", () => {
    const page = generatedPage({ theme: {}, scope, overview: '"type":"x"', map: { geo: "42.8, -1.6" } });
    expect(kinds(page)).toEqual(["calendar", "overview", "map"]);
  });
});
