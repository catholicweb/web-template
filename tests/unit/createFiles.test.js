import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";

// createFiles.js patches globalThis.fetch at module load, so we must save the
// original before the dynamic import and restore it afterward. It also reads
// `./docs/public/config.json` at import time, so we drop a deterministic fixture
// (nested, editor-style schema) there first — it is gitignored, so no repo files
// are touched.
const TEST_CONFIG = {
  site: { title: "Título del Sitio", description: "desc", languages: ["Español:es"] },
  _media: { base: "https://data.parroquia.app" },
};

let createFiles;
let originalFetch;

beforeAll(async () => {
  fs.mkdirSync("docs/public", { recursive: true });
  fs.writeFileSync("docs/public/config.json", JSON.stringify(TEST_CONFIG));
  originalFetch = globalThis.fetch;
  createFiles = await import("../../docs/.vitepress/createFiles.js");
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  fs.rmSync("docs/public/config.json", { force: true });
});

describe("resolveMedia", () => {
  it("passes absolute URLs through untouched", () => {
    expect(createFiles.resolveMedia("https://x.com/img.webp")).toBe("https://x.com/img.webp");
    expect(createFiles.resolveMedia("//cdn.example.com/img.webp")).toBe("//cdn.example.com/img.webp");
  });

  it("flattens legacy /media/ paths against the media base", () => {
    expect(createFiles.resolveMedia("/media/fotos/iglesia.jpg")).toBe(
      "https://data.parroquia.app/fotos-iglesia.jpg"
    );
  });

  it("returns falsy/non-media values unchanged", () => {
    expect(createFiles.resolveMedia("")).toBe("");
    expect(createFiles.resolveMedia("/foo.svg")).toBe("/foo.svg");
  });
});

describe("getConfig", () => {
  it("falls back to nested site.* / pages.languages fields", () => {
    const cfg = createFiles.getConfig();
    expect(cfg.title).toBe("Título del Sitio");
    expect(cfg.description).toBe("desc");
    expect(cfg.languages).toEqual(["Español:es"]);
    expect(cfg.theme).toEqual({});
  });
});
