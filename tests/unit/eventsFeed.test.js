import { describe, it, expect } from "vitest";
import { buildEventsFeed, nativeDays, TYPE_URI } from "../../docs/.vitepress/eventsFeed.js";

const now = new Date("2026-12-29T12:00:00Z");
const window = { from: "2027-01-01", to: "2027-02-28" };
const config = (list, extra = {}) => ({
  dev: { siteurl: "https://ex.test/" },
  info: { title: "P", places: [{ id: "p1", name: "Leitza", geo: "43.0,-1.9", address: "Plaza 1" }] },
  calendar: { events: { list } },
  ...extra,
});
const eventsOf = (r) => (r.feed?.["@graph"] ?? []).filter((n) => n["@type"] === "Event");
const mass = (o) => ({ type: "mass", title: "Misa", location: "p1", times: ["12:00"], ...o });
const days = (o) => nativeDays(o, window);

describe("nativeDays", () => {
  it("weekly, with exceptions in both date formats", () => {
    expect(days({ rrule: ["su"], except: ["03/01/2027", "2027-01-10"] }).slice(0, 2)).toEqual(["2027-01-17", "2027-01-24"]);
  });
  it("week of the month and last weekday", () => {
    expect(days({ rrule: ["sa", "week1"] })).toEqual(["2027-01-02", "2027-02-06"]);
    expect(days({ rrule: ["-1fr"] })).toEqual(["2027-01-29", "2027-02-26"]);
  });
  it("biweekly keeps its parity from a past start date", () => {
    expect(days({ rrule: ["su", "biweekly"], date: ["2026-12-13"] }).slice(0, 2)).toEqual(["2027-01-10", "2027-01-24"]);
  });
  it("monthly and yearly use the start date", () => {
    expect(days({ rrule: ["monthly"], date: ["2026-11-15"] })).toEqual(["2027-01-15", "2027-02-15"]);
    expect(days({ rrule: ["yearly"], date: ["2025-02-02"] })).toEqual(["2027-02-02"]);
  });
  it("does not start before the first date; one-off dates are kept", () => {
    expect(days({ rrule: ["su"], date: ["2027-02-21"] })).toEqual(["2027-02-21", "2027-02-28"]);
    expect(days({ rrule: ["never"], date: ["06/01/2027"] })).toEqual(["2027-01-06"]);
  });
  it("vigil means Saturday", () => {
    expect(days({ rrule: ["ve"] })[0]).toBe("2027-01-02");
  });
});

describe("buildEventsFeed", () => {
  it("publishes only the three types, with absolute unique ids and offsets", () => {
    const r = buildEventsFeed({ now, config: config([
      mass({ rrule: ["su"], times: ["10:00", "12.00"] }),
      mass({ rrule: ["su"] }),
      { type: "adoration", location: "p1", times: ["19:00"], rrule: ["th"] },
      { type: "confessions", location: "p1", times: ["18:00"], rrule: ["sa"] },
      { type: "group", location: "p1", times: ["18:00"], rrule: ["sa"] },
    ]) });
    const events = eventsOf(r);
    expect(new Set(events.map((e) => e.additionalType))).toEqual(new Set(["mass", "adoration", "confessions"].map((t) => TYPE_URI + t)));
    expect(new Set(events.map((e) => e["@id"])).size).toBe(events.length);
    expect(events.filter((e) => e.startDate.startsWith("2027-01-03")).map((e) => e.startDate)).toEqual(["2027-01-03T10:00:00+01:00", "2027-01-03T12:00:00+01:00"]);
    expect(events.some((e) => e.startDate.endsWith("+02:00"))).toBe(true); // past the March change
    expect(r.feed["@graph"][0].temporalCoverage).toBe("2026-12-29/2027-03-29");
  });

  it("leaves out and reports what has no time or no place", () => {
    const r = buildEventsFeed({ now, config: config([mass({ times: [], rrule: ["su"] }), mass({ location: "", rrule: ["mo"] })]) });
    expect(r.feed).toBeNull();
    expect(r.warnings).toHaveLength(2);
  });

  it("applies ICS interval, until, exdate, moved and cancelled instances", () => {
    const ev = (lines) => ["BEGIN:VEVENT", ...lines, "SUMMARY:Misa", "LOCATION:Leitza, Navarra", "END:VEVENT"];
    const at = (p, d, h = "12") => `${p};TZID=Europe/Madrid:${d}T${h}0000`;
    const text = [
      "BEGIN:VCALENDAR", "VERSION:2.0",
      ...ev(["UID:a", at("DTSTART", "20270103"), "RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20270228T230000Z", at("EXDATE", "20270117")]),
      ...ev(["UID:a", at("RECURRENCE-ID", "20270131"), at("DTSTART", "20270131", "13")]),
      ...ev(["UID:a", at("RECURRENCE-ID", "20270214"), at("DTSTART", "20270214"), "STATUS:CANCELLED"]),
      "END:VCALENDAR",
    ].join("\r\n");
    const r = buildEventsFeed({ now, config: config([]), sources: [{ text, type: "mass" }] });
    expect(eventsOf(r).map((e) => e.startDate.slice(0, 16))).toEqual(["2027-01-03T12:00", "2027-01-31T13:00", "2027-02-28T12:00"]);
  });
});
