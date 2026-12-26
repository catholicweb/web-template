import { describe, it, expect } from "vitest";
import { ordinaryWeek, occursOn, matchParish, checkMisas } from "../../docs/.vitepress/misasCheck.js";

const now = new Date("2026-12-26T12:00:00Z");
const config = { info: { places: [{ id: "a", name: "Leitza", geo: "43.0806, -1.9153" }] } };
const events = [{ type: "mass", locations: ["Leitza"], byday: ["TU"], times: ["19:00"] }];
const parish = (time) => ({ id: 7, name: "San Miguel", lat: 43.0807, long: -1.9153, mass: [{ time }] });
const answer = (byDate) => async (url) => ({ ok: true, json: async () => ({ morg: { data: byDate[new URL(url).searchParams.get("date")] || [] } }) });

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
    expect(matchParish(place, [parish("12:00"), { ...parish("12:00"), id: 8 }])).toBeNull();
  });

  it("keeps the misas.org times next to the site's", async () => {
    const r = await checkMisas(config, events, { now, fetchFn: answer({ "2027-01-12": [parish("18:30")] }) });
    expect(r.places[0].misas["2027-01-12"]).toEqual(["18:30"]);
    expect(r.places[0].web["2027-01-12"]).toEqual(["19:00"]);
    expect(r.places[0].misas["2027-01-13"]).toEqual([]);
  });

  it("fails rather than recording no Masses", async () => {
    await expect(checkMisas(config, events, { now, fetchFn: async () => ({ ok: false, status: 500 }) })).rejects.toThrow("500");
  });
});
