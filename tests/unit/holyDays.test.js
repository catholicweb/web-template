import { describe, it, expect } from "vitest";
import { holyDays, holyDatesFor, isHolyToken } from "../../docs/.vitepress/recurrence.js";
import { buildEventsFeed } from "../../docs/.vitepress/eventsFeed.js";
import { buildEvents } from "../../docs/.vitepress/calendar-core.js";
import { buildICS } from "../../docs/.vitepress/ics.js";

// Holy days (`fe`) and their eves (`ve`): the shared helpers, the website model, the .ics export and the feed.
const now = new Date("2026-12-29T12:00:00Z");
const S = (d) => `https://schema.org/${d}`;
const config = (list) => ({
  dev: { siteurl: "https://ex.test/" },
  info: { title: "P", places: [{ id: "p1", name: "Leitza", geo: "43.0,-1.9", address: "Plaza 1" }] },
  calendar: { events: { list } },
});
const eventsOf = (r) => (r.feed?.["@graph"] ?? []).filter((n) => n["@type"] === "Event");
const mass = (o) => ({ type: "mass", title: "Misa", location: "p1", times: ["12:00"], ...o });

describe("holy day helpers and the .ics export", () => {
  it("reads the site's list (ISO or legacy DD/MM/YYYY), sorted, without duplicates or impossible dates", () => {
    const { days, eves } = holyDays({ calendar: { holydays: ["2027-08-15", "2027-01-06", "15/08/2027", "2027-02-30", "soon", ""] } });
    expect(days).toEqual(["2027-01-06", "2027-08-15"]);
    expect(eves).toEqual(["2027-01-05", "2027-08-14"]);
  });
  it("the eve crosses month and year ends", () => {
    expect(holyDays({ calendar: { holydays: ["2027-01-01", "2027-03-01"] } }).eves).toEqual(["2026-12-31", "2027-02-28"]);
  });
  it("no list is an empty list", () => {
    expect(holyDays({})).toEqual({ days: [], eves: [] });
    expect(holyDays({ calendar: { holydays: "2027-08-15" } }).days).toEqual(["2027-08-15"]);
  });
  it("fe stands for the holy days, ve for their eves; neither is a weekday", () => {
    const holy = holyDays({ calendar: { holydays: ["2027-08-15"] } });
    expect(holyDatesFor(["fe"], holy)).toEqual(["2027-08-15"]);
    expect(holyDatesFor(["ve"], holy)).toEqual(["2027-08-14"]);
    expect(holyDatesFor(["su", "fe", "ve"], holy)).toEqual(["2027-08-14", "2027-08-15"]);
    expect(holyDatesFor(["su"], holy)).toEqual([]);
    expect(["fe", "ve", "sa"].map(isHolyToken)).toEqual([true, true, false]);
  });
  it("the .ics export keeps the weekly event's start and lists the holy days as dates", () => {
    const cfg = { calendar: { holydays: ["2027-01-06", "2027-08-15"], events: { list: [{ type: "mass", title: "Misa", times: ["12:00"], rrule: ["su", "fe"] }] } } };
    const ics = buildICS(buildEvents(cfg, now), { now });
    const vevents = ics.split("BEGIN:VEVENT").slice(1);
    expect(vevents).toHaveLength(2);
    // the Sundays start with the first Sunday, not with the first holy day
    expect(vevents[0]).toContain("DTSTART;TZID=Europe/Madrid:20270103T120000");
    expect(vevents[0]).toContain("RRULE:FREQ=WEEKLY;BYDAY=SU");
    expect(vevents[1]).toContain("DTSTART;TZID=Europe/Madrid:20270106T120000");
    expect(vevents[1]).toContain("RDATE;TZID=Europe/Madrid:20270815T120000");
    expect(vevents[1]).not.toContain("RRULE");
  });
});

describe("website events for holy days", () => {
  const withList = (list, holydays = ["2026-12-08", "2027-01-06", "2027-08-15"]) => ({
    ...config(list),
    "event-types": { list: [{ id: "Mass", label: "Misa" }] },
    calendar: { events: { list }, holydays },
  });

  it("lists them as dated lines of an event of their own; the weekly event is left as it was", () => {
    const [weekly, holy] = buildEvents(withList([mass({ rrule: ["su", "fe"] })]), now);
    expect(weekly).toMatchObject({ byday: ["SU"], dates: [] });
    expect(holy).toMatchObject({ title: "Misa", times: ["12:00"], byday: [], dates: ["2027-01-06", "2027-08-15"], createPage: false });
    expect(holy.id).toBeUndefined();
  });
  it("uses the eve of each holy day for `ve`", () => {
    const events = buildEvents(withList([mass({ rrule: ["sa", "ve"], times: ["19:00"] })]), now);
    expect(events.map((e) => e.byday)).toEqual([["SA"], []]);
    expect(events[1].dates).toEqual(["2027-01-05", "2027-08-14"]);
  });
  it("an event that is only holy days has no weekly event, and none at all without a list", () => {
    expect(buildEvents(withList([mass({ rrule: ["fe"] })]), now).map((e) => e.dates)).toEqual([["2027-01-06", "2027-08-15"]]);
    expect(buildEvents(withList([mass({ rrule: ["fe"] })], []), now)).toEqual([]);
  });
  it("keeps the event's own date next to the holy days", () => {
    const events = buildEvents(withList([mass({ rrule: ["fe"], date: ["2027-03-01"] })]), now);
    expect(events.map((e) => e.dates)).toEqual([["2027-03-01"], ["2027-01-06", "2027-08-15"]]);
  });
  it("events without holy tokens are exactly as before", () => {
    expect(buildEvents(withList([mass({ rrule: ["su"] })]), now)).toHaveLength(1);
  });
});

describe("the feed for holy days", () => {
  // 2027-01-03 is a Sunday: a holy day that a weekly Sunday schedule already has.
  const holydays = ["2027-01-01", "2027-01-03", "2027-01-06", "2027-03-19", "2027-08-15", "2026-12-08"];
  const holyConfig = (list, days = holydays) => ({ ...config(list), calendar: { events: { list }, holydays: days } });
  const build = (list, days) => buildEventsFeed({ now, config: holyConfig(list, days) });
  const graph = (r) => r.feed["@graph"];
  const HOLY = "https://ex.test/events.jsonld#HolyDay";
  const EVE = "https://ex.test/events.jsonld#HolyDayEve";
  const sundayMass = mass({ rrule: ["su", "fe"], times: ["12:00"] });

  it("publishes the holy days under their own key, apart from the weekly schedule", () => {
    const [e] = eventsOf(build([sundayMass])).filter((x) => !x.startDate);
    expect(e.eventSchedule).toEqual({ "@type": "Schedule", repeatFrequency: "P1W", byDay: S("Sunday"), startTime: "12:00:00", scheduleTimezone: "Europe/Madrid" });
    expect(e.holyDaySchedule).toEqual({ "@type": "Schedule", repeatFrequency: "P1D", byDay: HOLY, startTime: "12:00:00", scheduleTimezone: "Europe/Madrid" });
  });
  it("describes HolyDay in the feed, with the dates still to come", () => {
    const r = build([sundayMass]);
    const node = graph(r).find((n) => n["@id"] === HOLY);
    expect(node).toMatchObject({ "@type": "DayOfWeek", name: "Holy day", date: ["2027-01-01", "2027-01-03", "2027-01-06", "2027-03-19", "2027-08-15"] });
    expect(node.description).toContain("byDay");
    expect(r.feed["@context"]).toEqual(["https://schema.org", expect.objectContaining({ holyDaySchedule: expect.any(String), date: expect.any(Object) })]);
    // not a celebration: the client's list of elements does not have it
    expect(graph(r)[0].dataFeedElement.map((x) => x["@id"])).not.toContain(HOLY);
  });
  it("eves are their own day, and 've' alone is no longer Saturday", () => {
    const r = build([mass({ rrule: ["sa", "ve"], times: ["19:00"] })]);
    const [e] = eventsOf(r).filter((x) => !x.startDate);
    expect(e.eventSchedule).toMatchObject({ byDay: S("Saturday") });
    expect(e.holyDaySchedule).toMatchObject({ byDay: EVE, startTime: "19:00:00" });
    expect(graph(r).find((n) => n["@id"] === EVE).date).toContain("2027-01-05");
    expect(graph(r).find((n) => n["@id"] === EVE).date).not.toContain("2026-12-07"); // past
    const only = eventsOf(build([mass({ rrule: ["ve"], times: ["19:00"] })])).filter((x) => !x.startDate);
    expect(only[0].eventSchedule).toBeUndefined();
    expect(only[0].holyDaySchedule.byDay).toBe(EVE);
  });
  it("holy days and eves at the same time share one schedule", () => {
    const [e] = eventsOf(build([mass({ rrule: ["fe", "ve"], times: ["19:00"] })])).filter((x) => !x.startDate);
    expect(e.holyDaySchedule).toMatchObject({ byDay: [HOLY, EVE] });
  });
  it("lists the same celebrations date by date, pointing at the event that has the schedule", () => {
    const r = build([sundayMass]);
    const [recurring] = eventsOf(r).filter((x) => !x.startDate);
    const dated = eventsOf(r).filter((x) => x.startDate);
    expect(dated.map((x) => x.startDate)).toEqual(["2027-01-01T12:00:00+01:00", "2027-01-06T12:00:00+01:00", "2027-03-19T12:00:00+01:00"]);
    expect(dated.every((x) => x.superEvent["@id"] === recurring["@id"] && !x.eventSchedule && !x.holyDaySchedule)).toBe(true);
  });
  it("a holy day that a weekly schedule of the event already has is not listed twice", () => {
    const dated = eventsOf(build([sundayMass])).filter((x) => x.startDate);
    expect(dated.map((x) => x.startDate.slice(0, 10))).not.toContain("2027-01-03");
  });
  it("a reader that expands the schedule gets exactly the celebrations a date-only reader gets", () => {
    const r = build([mass({ rrule: ["fe"], times: ["12:00"] }), mass({ rrule: ["ve"], times: ["19:00"] })]);
    const nodes = Object.fromEntries(graph(r).filter((n) => n["@type"] === "DayOfWeek").map((n) => [n["@id"], n.date]));
    const fromSchedules = eventsOf(r)
      .filter((e) => e.holyDaySchedule)
      .flatMap((e) => [e.holyDaySchedule].flat().flatMap((s) => [s.byDay].flat().flatMap((d) => nodes[d].filter((day) => day >= "2026-12-29" && day <= "2027-03-29").map((day) => `${day}T${s.startTime.slice(0, 5)}`))));
    const fromDates = eventsOf(r).filter((e) => e.startDate && e.superEvent).map((e) => `${e.startDate.slice(0, 10)}T${e.startDate.slice(11, 16)}`);
    expect(fromDates.sort()).toEqual(fromSchedules.sort());
    expect(fromDates.length).toBeGreaterThan(4);
  });
  it("an exception on the event removes that holy day from the schedule and from the dated copies", () => {
    const r = build([mass({ rrule: ["fe"], times: ["12:00"], except: ["2027-01-06"] })]);
    expect(eventsOf(r).filter((e) => e.startDate).map((e) => e.startDate.slice(0, 10))).toEqual(["2027-01-01", "2027-01-03", "2027-03-19"]);
    expect(eventsOf(r).find((e) => e.holyDaySchedule).holyDaySchedule.exceptDate).toEqual(["2027-01-06"]);
  });
  it("feeds with no holy token are unchanged", () => {
    const r = buildEventsFeed({ now, config: config([mass({ rrule: ["su"] })]) });
    expect(r.feed["@context"]).toBe("https://schema.org");
    expect(graph(r).some((n) => n["@type"] === "DayOfWeek")).toBe(false);
    expect(eventsOf(r)[0].holyDaySchedule).toBeUndefined();
  });
  it("without a list nothing is published for them, and the build says so", () => {
    const r = build([sundayMass], []);
    const [e] = eventsOf(r);
    expect(e.holyDaySchedule).toBeUndefined();
    expect(e.eventSchedule).toMatchObject({ byDay: S("Sunday") });
    expect(r.warnings.join()).toContain("Festivos");
    expect(r.feed["@context"]).toBe("https://schema.org");
  });
});
