import { describe, it, expect } from "vitest";
import { ordinaryWeek, occursOn, matchParish, checkMisas, misasTimes } from "../../docs/.vitepress/misasCheck.js";

const now = new Date("2026-12-26T12:00:00Z");
const config = { info: { places: [{ id: "a", name: "Leitza", geo: "43.0806, -1.9153" }, { id: "h", name: "Ermita", geo: "43.0806, -1.9153" }] } };
const events = [{ type: "mass", locations: ["Leitza"], byday: ["TU"], times: ["19:00"] }];
const near = { id: 7, uri: "san-miguel-leitza", name: "San Miguel", lat: "43.0807", long: "-1.9153", mass: null };
const parish = {
  uri: near.uri,
  telephone: "948000000",
  email: "a@b.org",
  web: null,
  periods: [
    { begin: { month: 9, day: 1 }, end: { month: 6, day: 30 }, masses: [{ days: [0, 9], time: "12:00" }, { days: [2, 7], time: "18:30" }] },
    { begin: { month: 7, day: 1 }, end: { month: 8, day: 31 }, masses: [{ days: [0], time: "11:00" }] },
  ],
};
const answer = async (url) => ({ ok: true, status: 200, json: async () => (url.includes("parishsearch") ? { pars: [near] } : parish) });

describe("misas check", () => {
  it("picks a week without holidays", () => {
    expect(ordinaryWeek(now)[0]).toBe("2027-01-11");
    expect(ordinaryWeek(new Date("2027-03-19T12:00:00Z"))[0]).toBe("2027-04-05");
  });

  it("applies weeks of the month and exceptions", () => {
    const ev = { byday: ["SU"], byweek: ["WEEK2"], exceptions: ["14/02/2027"] };
    expect(occursOn(ev, "2027-01-10")).toBe(true);
    expect(occursOn(ev, "2027-01-17")).toBe(false);
    expect(occursOn(ev, "2027-02-14")).toBe(false);
  });

  it("does not guess between two close parishes", () => {
    const place = { name: "Leitza", pos: { lat: 43.0806, lon: -1.9153 } };
    expect(matchParish(place, [near, { ...near, id: 8 }])).toBeNull();
  });

  it("reads the season and the vigils", () => {
    expect(misasTimes(parish, "2027-01-16")).toEqual(["18:30"]);
    expect(misasTimes(parish, "2027-07-11")).toEqual(["11:00"]);
  });

  it("keeps the misas.org times next to the site's, and identifies the rest", async () => {
    const r = await checkMisas(config, events, { now, fetchFn: answer });
    expect(r.places[0].misas["2027-01-12"]).toEqual(["18:30"]);
    expect(r.places[0].web["2027-01-12"]).toEqual(["19:00"]);
    expect(r.places[0].social).toEqual(["948000000", "a@b.org"]);
    expect(r.identified[0].misasUri).toBe("san-miguel-leitza");
  });

  it("fails rather than recording no Masses", async () => {
    await expect(checkMisas(config, events, { now, fetchFn: async () => ({ ok: false, status: 500 }) })).rejects.toThrow("500");
  });
});
