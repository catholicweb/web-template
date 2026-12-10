import { describe, it, expect } from "vitest";
import { generatedPage } from "../../docs/.vitepress/generatedPages.js";
import { createContext, prepare, autocomplete, finalize, mentions } from "../../docs/.vitepress/pageBuilder.js";

const scope = { filter: "location:Doneztebe" };
const kinds = (page) => page.sections.map((s) => s._block ?? s.type);

describe("automatic feed sections", () => {
  const videos = [{ videoId: "v1", title: "Fiestas de Eugi 2026" }, { videoId: "v2", title: "Eugenio canta" }];
  const instagram = [{ videoId: "p1", title: "Misa en Zubiri", url: "https://instagram.com/p/p1", image: "/instagram/p1.jpg" }];
  const run = async (page) => {
    const ctx = createContext({ videos, instagram });
    const data = prepare(page, "eugi");
    await autocomplete(data, [], ctx);
    return (await finalize(data, ctx.NAMING.TARGET_LANGS[0], ctx)).sections;
  };

  it("goes before the map, matches whole words and hides empty sections", async () => {
    const page = generatedPage({ theme: { navStyle: ["showEvents"] }, name: "Eugi", map: { geo: "42.9, -1.5", address: "Eugi" } });
    expect(page.sections.map((s) => s._block)).toEqual(["video-channel", "video-instagram", "map"]);
    const [youtube, insta] = await run(page);
    expect(youtube.elements.map((v) => v.videoId)).toEqual(["v1"]);
    expect(youtube.tags).not.toContain("hidden");
    expect(insta.elements).toEqual([]);
    expect(insta.tags).toContain("hidden");
  });

  it("ignores accents and case", () => {
    expect(mentions({ title: "Romería a RONCESVALLES" }, "romeria a Roncesvalles")).toBe(true);
    expect(mentions({ title: "x", playlist: "Zubiri" }, "Zubiri")).toBe(true);
    expect(mentions({ title: "Eugenio" }, "Eugi")).toBe(false);
  });

  it("does not duplicate a hand-made section", () => {
    const page = generatedPage({ theme: { navStyle: ["showEvents"] }, name: "Eugi", sections: [{ type: "video-channel" }] });
    expect(page.sections.map((s) => s._block ?? s.type)).toEqual(["video-channel", "video-instagram"]);
  });
});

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
