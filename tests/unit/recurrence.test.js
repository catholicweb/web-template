import { describe, it, expect } from "vitest";
import { weekOrdinal, isWeekToken, inMonthWeeks, rruleTokens, seasonMonths, seasonOf, SEASON_MONTHS } from "../../docs/.vitepress/recurrence.js";
import { buildEventsFeed, nativeDays } from "../../docs/.vitepress/eventsFeed.js";
import { buildICS, buildRules, matches } from "../../docs/.vitepress/ics.js";
import { buildEvents } from "../../docs/.vitepress/calendar-core.js";
import { lineStatus } from "../../docs/.vitepress/calendar-view.js";
import { groupEvents, formatDate } from "../../docs/.vitepress/utils.js";
import { describeRecurrence } from "../../docs/.vitepress/theme/poster/posterModel.js";
import { occursOn } from "../../docs/.vitepress/misasCheck.js";
import { getJSONLD } from "../../docs/.vitepress/seo.js";

const S = (d) => `https://schema.org/${d}`;

describe("recurrence helpers", () => {
  it("reads week tokens, the last week included", () => {
    expect(["WEEK1", "week5", "WEEKLAST", "weeklast", " weeklast "].map(weekOrdinal)).toEqual([1, 5, -1, -1, -1]);
    expect(["week0", "week6", "weeks", "su", "", null].map(weekOrdinal)).toEqual([null, null, null, null, null, null]);
    expect(isWeekToken("weeklast")).toBe(true);
  });
  it("last week = the last 7 days, every month (week5 is not)", () => {
    // February 2027 has 28 days: no 5th Sunday, but a last one (Feb 28).
    expect(inMonthWeeks(2027, 2, 28, [-1])).toBe(true);
    expect(inMonthWeeks(2027, 2, 21, [-1])).toBe(false);
    expect(inMonthWeeks(2027, 2, 28, [5])).toBe(false);
    expect(inMonthWeeks(2027, 1, 31, [-1])).toBe(true);
    expect(inMonthWeeks(2027, 1, 24, [-1])).toBe(false);
    expect(inMonthWeeks(2027, 1, 10, [])).toBe(true);
  });
  it("summer is July and August, winter the rest; both or none is all year", () => {
    expect(seasonMonths(["su", "summer"])).toEqual([7, 8]);
    expect(seasonMonths(["winter"])).toEqual(SEASON_MONTHS.winter);
    expect(SEASON_MONTHS.winter).toHaveLength(10);
    expect(seasonMonths(["summer", "winter"])).toBeNull();
    expect(seasonMonths(["su"])).toBeNull();
    expect(seasonOf(["summer"])).toBe("summer");
    expect(seasonOf(["summer", "winter"])).toBeNull();
    expect(rruleTokens(["mo,tu", "Summer"])).toEqual(["mo", "tu", "summer"]);
  });
});

describe("last week of the month", () => {
  const window = { from: "2027-01-01", to: "2027-03-31" };
  it("is the last weekday of the month, in the day-by-day expansion", () => {
    expect(nativeDays({ rrule: ["su", "weeklast"] }, window)).toEqual(["2027-01-31", "2027-02-28", "2027-03-28"]);
    expect(nativeDays({ rrule: ["sa", "su", "weeklast"] }, window)).toEqual(["2027-01-30", "2027-01-31", "2027-02-27", "2027-02-28", "2027-03-27", "2027-03-28"]);
  });
  it("is published as -1SU, like the typed -1su", () => {
    const now = new Date("2026-12-29T12:00:00Z");
    const config = { dev: { siteurl: "https://ex.test/" }, info: { title: "P", places: [{ id: "p1", name: "Leitza" }] }, calendar: { events: { list: [{ type: "mass", title: "Misa", location: "p1", times: ["12:00"], rrule: ["su", "weeklast"] }] } } };
    const schedules = buildEventsFeed({ now, config }).feed["@graph"].filter((n) => n["@type"] === "Event").flatMap((e) => [e.eventSchedule].flat());
    expect(schedules).toEqual([{ "@type": "Schedule", repeatFrequency: "P1M", byDay: "-1SU", startTime: "12:00:00", scheduleTimezone: "Europe/Madrid" }]);
  });
  it("goes to the page (byweek), the ICS (BYDAY=-1SU) and the calendar line", () => {
    const events = buildEvents({ calendar: { events: { list: [{ type: "mass", title: "Misa", times: ["12:00"], rrule: ["su", "weeklast"] }] } } });
    expect(events[0]).toMatchObject({ byday: ["SU"], byweek: ["WEEKLAST"], season: [], bymonth: [] });
    expect(buildICS([{ title: "Misa", times: ["12:00"], dates: [], byday: ["SU"], byweek: ["WEEKLAST"] }])).toContain("RRULE:FREQ=MONTHLY;BYDAY=-1SU");
    expect(buildRules(["SU"], ["WEEKLAST"])).toEqual([{ n: -1, day: "SU" }]);
    // 2027-01-31 is the last Sunday: the line is today only then
    const stub = [{ byweek: ["WEEKLAST"] }];
    expect(lineStatus(["SU"], stub, "2027-01-31", 0, { recurring: true }).today).toBe(true);
    expect(lineStatus(["SU"], stub, "2027-01-24", 0, { recurring: true }).today).toBe(false);
  });
  it("is named in the page language", () => {
    expect(formatDate("WEEKLAST", "Español:es")).toBe("Última semana");
    expect(formatDate("weeklast", "Euskara:eu")).toBe("Azken astea");
    expect(describeRecurrence({ byday: ["SU"], byweek: ["WEEKLAST"] }, "es")).toBe("Cada domingo · última semana del mes");
    expect(describeRecurrence({ byday: ["SU"], byweek: ["WEEK1", "WEEKLAST"] }, "en")).toBe("Every Sunday · week 1 of the month · last week of the month");
  });
  it("misas check honours it", () => {
    expect(occursOn({ byday: ["SU"], byweek: ["WEEKLAST"] }, "2027-01-31")).toBe(true);
    expect(occursOn({ byday: ["SU"], byweek: ["WEEKLAST"] }, "2027-01-24")).toBe(false);
  });
});

describe("summer / winter timetable", () => {
  const now = new Date("2027-06-20T12:00:00Z");
  const config = (list) => ({ dev: { siteurl: "https://ex.test/" }, info: { title: "P", places: [{ id: "p1", name: "Leitza" }] }, calendar: { events: { list } } });
  const mass = (o) => ({ type: "mass", title: "Misa", location: "p1", rrule: ["su"], ...o });
  const feed = (list) => buildEventsFeed({ now, days: 120, config: config(list) }).feed["@graph"].filter((n) => n["@type"] === "Event");
  const window = { from: "2027-06-20", to: "2027-09-10" };

  it("only fires in its months", () => {
    expect(nativeDays({ rrule: ["su", "summer"] }, window)).toEqual(["2027-07-04", "2027-07-11", "2027-07-18", "2027-07-25", "2027-08-01", "2027-08-08", "2027-08-15", "2027-08-22", "2027-08-29"]);
    const winter = nativeDays({ rrule: ["su", "winter"] }, window);
    expect(winter).toEqual(["2027-06-20", "2027-06-27", "2027-09-05"]);
    expect(nativeDays({ rrule: ["su", "summer", "winter"] }, window)).toHaveLength(12);
  });
  it("explicit dates are kept whatever the season", () => {
    expect(nativeDays({ rrule: ["su", "summer"], date: ["2027-06-23"] }, window)).toContain("2027-06-23");
  });
  it("publishes one named Schedule per season, with byMonth and an identifier", () => {
    const events = feed([mass({ times: ["20:00"], rrule: ["su", "summer"] }), mass({ times: ["19:00"], rrule: ["su", "winter"] })]);
    const schedules = events.flatMap((e) => [e.eventSchedule].flat());
    expect(schedules).toEqual([
      { "@type": "Schedule", name: "Winter schedule", identifier: { "@type": "PropertyValue", propertyID: "season", value: "winter" }, repeatFrequency: "P1W", byDay: S("Sunday"), byMonth: [1, 2, 3, 4, 5, 6, 9, 10, 11, 12], startTime: "19:00:00", scheduleTimezone: "Europe/Madrid" },
      { "@type": "Schedule", name: "Summer schedule", identifier: { "@type": "PropertyValue", propertyID: "season", value: "summer" }, repeatFrequency: "P1W", byDay: S("Sunday"), byMonth: [7, 8], startTime: "20:00:00", scheduleTimezone: "Europe/Madrid" },
    ]);
  });
  it("combines with the last week of the month", () => {
    const [s] = feed([mass({ times: ["20:00"], rrule: ["su", "weeklast", "summer"] })]).flatMap((e) => [e.eventSchedule].flat());
    expect(s).toMatchObject({ repeatFrequency: "P1M", byDay: "-1SU", byMonth: [7, 8], identifier: { value: "summer" } });
  });
  it("both seasons, or none, is not a season", () => {
    const [s] = feed([mass({ times: ["20:00"], rrule: ["su", "summer", "winter"] })]).flatMap((e) => [e.eventSchedule].flat());
    expect(s.byMonth).toBeUndefined();
    expect(s.name).toBeUndefined();
  });
  it("a yearly feast keeps its own month", () => {
    const [s] = feed([mass({ times: ["20:00"], rrule: ["yearly", "summer"], date: ["2026-08-15"] })]).flatMap((e) => [e.eventSchedule].flat());
    expect(s).toMatchObject({ repeatFrequency: "P1Y", byMonth: 8, byMonthDay: 15 });
    expect(s.name).toBeUndefined();
  });

  it("reaches the page: byday, season and its months", () => {
    const [e] = buildEvents({ calendar: { events: { list: [{ type: "mass", title: "Misa", times: ["20:00"], rrule: ["su", "summer"] }] } } });
    expect(e).toMatchObject({ byday: ["SU"], season: ["SUMMER"], bymonth: [7, 8] });
  });
  it("is named on the page, next to the weeks", () => {
    const e = { title: "Misa", byday: ["SU"], byweek: ["WEEK1"], season: ["SUMMER"], dates: [], times: ["20:00"], locations: [] };
    expect(Object.keys(groupEvents([e], ["byweek"]))).toEqual(["WEEK1", "SUMMER"]);
    expect(formatDate("SUMMER", "Español:es")).toBe("Horario de verano");
    expect(formatDate("WINTER", "Euskara:eu")).toBe("Neguko ordutegia");
    expect(describeRecurrence({ byday: ["SU"], season: ["SUMMER"] }, "es")).toBe("Cada domingo · horario de verano");
    expect(describeRecurrence({ byday: ["SU"], season: ["SUMMER", "WINTER"] }, "es")).toBe("Cada domingo");
  });
  it("a line outside its season fades, inside it does not", () => {
    const stub = [{ bymonth: [7, 8] }];
    const fade = (today) => lineStatus(["SU"], stub, today, 0, { recurring: true }).muted;
    expect(fade("2027-01-12")).toBe(true);
    expect(fade("2027-07-12")).toBe(false);
    // two weeks before July the next Sunday is still out of season, a week before it is not
    expect(fade("2027-06-16")).toBe(true);
    expect(fade("2027-06-28")).toBe(false);
    // a line that also has a year-round event is never muted
    expect(lineStatus(["SU"], [{ bymonth: [7, 8] }, {}], "2027-01-12", 0).muted).toBe(false);
  });
  it("goes to the ICS as BYMONTH", () => {
    const ev = { title: "Misa", times: ["20:00"], dates: [], byday: ["SU"], byweek: [], bymonth: [7, 8] };
    const ics = buildICS([ev], { now: new Date("2027-01-12T12:00:00Z") });
    expect(ics).toContain("RRULE:FREQ=WEEKLY;BYDAY=SU;BYMONTH=7,8");
    expect(ics).toContain("DTSTART;TZID=Europe/Madrid:20270704T200000"); // the first Sunday of July
    expect(matches({ y: 2027, m: 1, d: 10 }, buildRules(["SU"]), [7, 8])).toBe(false);
  });
  it("misas check only finds it in its months", () => {
    const ev = { byday: ["SU"], byweek: [], bymonth: [7, 8] };
    expect(occursOn(ev, "2027-07-04")).toBe(true);
    expect(occursOn(ev, "2027-01-10")).toBe(false);
  });
});

describe("page JSON-LD schedule", () => {
  const config = { dev: { siteurl: "https://test.parroquia.app" }, info: { title: "P", description: "d", places: [] } };
  const ev = { title: "Misa", type: "mass", dates: [], times: ["20:00"], byday: ["SU"], byweek: [], season: [], bymonth: [], locations: [] };
  const schedule = (o) => JSON.parse(getJSONLD({ seo: { event: { ...ev, ...o } } }, config, "misa")[0][2])["@graph"].find((n) => n["@type"] === "Schedule");
  it("uses RFC 5545 byDay text for weeks, with -1 for the last, and byMonth for a season", () => {
    // Only upcoming dates get a Schedule, so the season covers the current month (and the next) whatever today is.
    const month = new Date().getUTCMonth() + 1;
    const months = [month, (month % 12) + 1];
    expect(schedule({ byweek: ["WEEK1", "WEEKLAST"], season: ["SUMMER"], bymonth: months })).toMatchObject({ repeatFrequency: "P1M", byDay: ["1SU", "-1SU"], byMonth: months, description: "Summer schedule" });
    expect(schedule({})).toMatchObject({ repeatFrequency: "P1W", byDay: [S("Sunday")] });
    expect(schedule({ byweek: ["WEEK2"] }).byWeek).toBeUndefined();
  });
});
