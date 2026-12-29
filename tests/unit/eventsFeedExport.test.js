import { describe, it, expect, vi, afterEach } from "vitest";

const written = vi.hoisted(() => []);
const removed = vi.hoisted(() => []);
const config = vi.hoisted(() => ({
  dev: { siteurl: "https://ex.test" },
  "event-types": { list: [{ id: "mass", calendar: ["https://cal.test/a.ics"] }] },
  info: { places: [] },
  calendar: { events: { list: [{ type: "mass", location: "Leitza", times: ["12:00"], rrule: ["su"] }] } },
}));
vi.mock("../../docs/.vitepress/node_utils.js", async (original) => ({
  ...(await original()),
  read: () => config,
  write: (file) => written.push(file),
  fs: { mkdirSync: () => {}, writeFileSync: () => {}, rmSync: (f) => removed.push(f) },
}));
const { fetchCalendar } = await import("../../docs/.vitepress/calendar.js");
afterEach(() => vi.unstubAllGlobals());
const feed = "./docs/public/events.jsonld";

describe("events.jsonld export", () => {
  it("is withheld when a calendar cannot be read", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 500 }));
    await fetchCalendar();
    expect(removed).toContain(feed);
    expect(written).not.toContain(feed);
  });
  it("is written when every calendar is read", async () => {
    vi.stubGlobal("fetch", async () => new Response("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR"));
    await fetchCalendar();
    expect(written).toContain(feed);
  });
});
