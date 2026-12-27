import { describe, it, expect } from "vitest";
import { ordinaryWeek, occursOn, checkMisas, misasTimes } from "../../docs/.vitepress/misasCheck.js";

const now = new Date("2026-12-26T12:00:00Z");
const config = { info: { places: [{ id: "a", name: "Leitza", misasUri: "san-miguel-leitza" }, { id: "b", name: "Areso", geo: "43.0, -1.9" }] } };
const events = [
  { type: "mass", locations: ["Leitza"], byday: ["TU"], times: ["19:00"] },
  { type: "mass", locations: ["Areso"], byday: ["SU"], times: ["10:00"] },
];
const parish = {
  telephone: "948000000",
  email: "a@b.org",
  web: null,
  periods: [
    { begin: { month: 9, day: 1 }, end: { month: 6, day: 30 }, masses: [{ days: [0, 9], time: "12:00" }, { days: [2, 7], time: "18:30" }] },
    { begin: { month: 7, day: 1 }, end: { month: 8, day: 31 }, masses: [{ days: [0], time: "11:00" }] },
  ],
};
const answer = async () => ({ ok: true, status: 200, json: async () => parish });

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

  it("reads the season and the vigils", () => {
    expect(misasTimes(parish, "2027-01-16")).toEqual(["18:30"]);
    expect(misasTimes(parish, "2027-07-11")).toEqual(["11:00"]);
  });

  it("reads only the places that have a uri", async () => {
    const urls = [];
    const r = await checkMisas(config, events, { now, fetchFn: (url) => (urls.push(url), answer()) });
    expect(urls).toEqual(["https://misas.org/api/parishbyuri/san-miguel-leitza"]);
    expect(r.places[0].misas["2027-01-12"]).toEqual(["18:30"]);
    expect(r.places[0].web["2027-01-12"]).toEqual(["19:00"]);
    expect(r.unmatched).toEqual(["Areso"]);
  });

  it("leaves one-off Masses out of the weekly pattern", async () => {
    const oneOff = { type: "mass", locations: ["Leitza"], byday: [], dates: ["2027-01-13"], times: ["11:00"] };
    const r = await checkMisas(config, [...events, oneOff], { now, fetchFn: answer });
    expect(r.places[0].web["2027-01-13"]).toEqual([]);
  });

  it("keeps the weeks of the month on each time", async () => {
    const monthly = { periods: [{ masses: [{ days: [7], time: "17:00", weeks: [1], weeks_negative: 0 }] }] };
    const mine = [{ type: "mass", locations: ["Leitza"], byday: ["SA"], byweek: ["WEEK1"], times: ["17:00"] }];
    const r = await checkMisas(config, mine, { now, fetchFn: async () => ({ ok: true, status: 200, json: async () => monthly }) });
    expect(r.places[0].misas["2027-01-16"]).toEqual(["17:00@1"]);
    expect(r.places[0].web["2027-01-16"]).toEqual(["17:00@1"]);
  });

  it("publishes adoration next to the Masses, and keeps feasts", async () => {
    const feasts = { masses: [{ name: "Jueves Santo", time: "19:00" }] };
    const data = { ...parish, feasts, adorations: [{ begin: "20:15", end: "21:00", days: [5], comments: "En invierno" }] };
    const mine = [...events, { type: "other", title: "Adoración", locations: ["Leitza"], byday: ["TH"], times: ["20:00"] }];
    const r = await checkMisas(config, mine, { now, fetchFn: async () => ({ ok: true, status: 200, json: async () => data }) });
    expect(r.places[0].adoration.misas["2027-01-15"]).toEqual(["20:15"]);
    expect(r.places[0].adoration.web["2027-01-14"]).toEqual(["20:00"]);
    expect(r.places[0].adoration.notes).toEqual(["En invierno"]);
    expect(r.places[0].feasts).toEqual(feasts);
  });

  it("records the place's own page", async () => {
    const r = await checkMisas(config, events, { now, fetchFn: answer, pages: new Map([["Leitza", "/leitza/"]]) });
    expect(r.places[0].page).toBe("/leitza/");
  });

  it("compares a place that has no Masses on the site", async () => {
    const r = await checkMisas(config, [], { now, fetchFn: answer });
    expect(r.places[0].misas["2027-01-12"]).toEqual(["18:30"]);
    expect(r.places[0].web["2027-01-12"]).toEqual([]);
    expect(r.unmatched).toEqual([]);
  });

  it("fails rather than recording no Masses", async () => {
    await expect(checkMisas(config, events, { now, fetchFn: async () => ({ ok: false, status: 500 }) })).rejects.toThrow("500");
  });
});
