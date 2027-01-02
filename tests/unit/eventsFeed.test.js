import { describe, it, expect } from "vitest";
import { buildEventsFeed, languageCode, lastGoodFeed, nativeDays, nativeSeries, postalAddress, TYPE_URIS } from "../../docs/.vitepress/eventsFeed.js";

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
  it("holy days and their eves come from the site's list, not from a weekday", () => {
    const holy = { days: ["2027-01-06", "2027-02-10", "2027-05-01"], eves: ["2027-01-05", "2027-02-09", "2027-04-30"] };
    expect(nativeDays({ rrule: ["fe"] }, window, () => {}, holy)).toEqual(["2027-01-06", "2027-02-10"]);
    expect(nativeDays({ rrule: ["ve"] }, window, () => {}, holy)).toEqual(["2027-01-05", "2027-02-09"]);
    expect(nativeDays({ rrule: ["sa", "ve"], except: ["2027-01-05"] }, window, () => {}, holy).slice(0, 3)).toEqual(["2027-01-02", "2027-01-09", "2027-01-16"]);
    // "ve" alone is no longer Saturday
    expect(days({ rrule: ["ve"] })).toEqual([]);
  });
  it("a season limits the holy days too", () => {
    const holy = { days: ["2027-01-06", "2027-07-25"], eves: [] };
    const july = { from: "2027-01-01", to: "2027-12-31" };
    expect(nativeDays({ rrule: ["fe", "summer"] }, july, () => {}, holy)).toEqual(["2027-07-25"]);
    expect(nativeDays({ rrule: ["fe", "winter"] }, july, () => {}, holy)).toEqual(["2027-01-06"]);
  });
  it("warns when holy days are asked for and the site has no list", () => {
    const warnings = [];
    expect(nativeDays({ rrule: ["fe"] }, window, (w) => warnings.push(w))).toEqual([]);
    expect(warnings.join()).toContain("Festivos");
  });
});

const eventsFor = (list, sources = []) => eventsOf(buildEventsFeed({ now, config: config(list), sources }));
const schedulesOf = (events) => events.flatMap((e) => [e.eventSchedule ?? []].flat());
const S = (d) => `https://schema.org/${d}`;
const scheduleFor = (o) => schedulesOf(eventsFor([mass(o)]));

// An independent reader of the published schedules, as a consumer would write it.
function expand(schedules) {
  const out = [];
  const utc = (d) => Date.parse(`${d}T00:00:00Z`);
  const week = (d) => Math.floor((utc(d) / 86400000 + 3) / 7);
  for (let t = utc(window.from); t <= utc(window.to); t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10);
    const date = new Date(t);
    const dom = date.getUTCDate();
    const code = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"][date.getUTCDay()];
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    const hit = schedules.some((s) => {
      if (s.startDate && day < s.startDate) return false;
      if (s.repeatFrequency === "P2W" && (week(day) - week(s.startDate)) % 2 !== 0) return false;
      if (s.byMonthDay) return s.byMonthDay === dom;
      return [s.byDay].flat().some((b) => {
        if (b.startsWith("https")) return b.endsWith(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][date.getUTCDay()]);
        const n = parseInt(b, 10);
        return b.endsWith(code) && (n > 0 ? Math.ceil(dom / 7) === n : Math.ceil((last - dom + 1) / 7) === -n);
      });
    });
    if (hit) out.push(day);
  }
  return out;
}

describe("schedules from the editor", () => {
  it("lists weekdays in one schedule, without dates", () => {
    const [e] = eventsFor([mass({ rrule: ["fr", "mo", "tu"] })]);
    expect(e.startDate).toBeUndefined();
    expect(e.eventSchedule).toEqual({ "@type": "Schedule", repeatFrequency: "P1W", byDay: [S("Monday"), S("Tuesday"), S("Friday")], startTime: "12:00:00", scheduleTimezone: "Europe/Madrid" });
  });
  it("uses BYDAY notation for ordinals", () => {
    expect(scheduleFor({ rrule: ["mo", "week2"] })[0]).toMatchObject({ repeatFrequency: "P1M", byDay: "2MO" });
    expect(scheduleFor({ rrule: ["fr", "week1", "week3"] })[0].byDay).toEqual(["1FR", "3FR"]);
    expect(scheduleFor({ rrule: ["-1fr"] })[0]).toMatchObject({ repeatFrequency: "P1M", byDay: "-1FR" });
    expect(scheduleFor({ rrule: ["-1fr"] })[0].byMonthWeek).toBeUndefined();
  });
  it("gives each biweekly weekday its own first date", () => {
    const s = scheduleFor({ rrule: ["su", "mo", "biweekly"], date: ["2026-12-13"] });
    expect(s.map((x) => [x.repeatFrequency, x.byDay, x.startDate])).toEqual(expect.arrayContaining([["P2W", S("Sunday"), "2026-12-13"], ["P2W", S("Monday"), "2026-12-21"]]));
  });
  it("monthly and yearly", () => {
    expect(scheduleFor({ rrule: ["monthly"], date: ["2026-11-15"] })[0]).toMatchObject({ repeatFrequency: "P1M", byMonthDay: 15 });
    expect(scheduleFor({ rrule: ["yearly"], date: ["2025-02-02"] })[0]).toMatchObject({ repeatFrequency: "P1Y", byMonth: 2, byMonthDay: 2 });
  });
  it("keeps only upcoming cancellations that the rule would hit", () => {
    expect(scheduleFor({ rrule: ["su"], except: ["2020-01-05", "03/01/2027", "2027-01-04"] })[0].exceptDate).toEqual(["2027-01-03"]);
  });
  it("publishes one-off dates as single events", () => {
    const events = eventsFor([mass({ rrule: ["su"], date: ["2027-01-03", "2027-01-06"] })]);
    expect(events.filter((e) => e.startDate).map((e) => e.startDate)).toEqual(["2027-01-06T12:00:00+01:00"]);
  });
  it("schedules say the same dates as the day-by-day expansion", () => {
    for (const o of [{ rrule: ["sa", "week1"] }, { rrule: ["-1fr"] }, { rrule: ["su", "biweekly"] }, { rrule: ["monthly"], date: ["2026-12-31"] }]) {
      const [event] = eventsFor([mass(o)]);
      expect(nativeSeries(o, window).atoms.length).toBeGreaterThan(0);
      expect(expand([event.eventSchedule].flat())).toEqual(nativeDays(o, window));
    }
  });
});

describe("the whole feed", () => {
  it("groups a church's times under one event and publishes only the three types", () => {
    const events = eventsFor([
      mass({ rrule: ["su"], times: ["10:00", "12.00"] }),
      mass({ rrule: ["su"] }),
      { type: "adoration", location: "p1", times: ["19:00"], rrule: ["th"] },
      { type: "confessions", location: "p1", times: ["18:00"], rrule: ["sa"] },
      { type: "group", location: "p1", times: ["18:00"], rrule: ["sa"] },
    ]);
    expect(events.map((e) => e.additionalType).sort()).toEqual(["Q1059575", "Q132612", "Q14955083"].map((q) => `http://www.wikidata.org/entity/${q}`));
    expect(schedulesOf(events.filter((e) => e.additionalType === TYPE_URIS.mass)).map((s) => s.startTime)).toEqual(["10:00:00", "12:00:00"]);
  });
  it("leaves out and reports what has no time or no place", () => {
    const r = buildEventsFeed({ now, config: config([mass({ times: [], rrule: ["su"] }), mass({ location: "", rrule: ["mo"] })]) });
    expect(r.feed).toBeNull();
    expect(r.warnings).toHaveLength(2);
  });
});

describe("monthly on the last Sunday", () => {
  const monthly = { "@type": "Schedule", repeatFrequency: "P1M", byDay: "-1SU", startTime: "12:00:00", scheduleTimezone: "Europe/Madrid" };
  it("is one P1M schedule, also when \"monthly\" is ticked too", () => {
    expect(scheduleFor({ rrule: ["-1su"] })).toEqual([monthly]);
    expect(scheduleFor({ rrule: ["-1su", "monthly"], date: ["2027-01-31"] })).toEqual([{ ...monthly, startDate: "2027-01-31" }]);
    expect(days({ rrule: ["-1su", "monthly"], date: ["2027-01-31"] })).toEqual(["2027-01-31", "2027-02-28"]);
  });
  it("from an imported calendar", () => {
    for (const rule of ["FREQ=MONTHLY;BYDAY=-1SU", "FREQ=MONTHLY;BYDAY=SU;BYSETPOS=-1"]) {
      const text = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART;TZID=Europe/Madrid:20270131T120000\r\nRRULE:${rule}\r\nSUMMARY:Misa\r\nLOCATION:Leitza\r\nEND:VEVENT\r\nEND:VCALENDAR`;
      expect(schedulesOf(eventsFor([], [{ type: "mass", text }]))[0]).toMatchObject({ repeatFrequency: "P1M", byDay: "-1SU" });
    }
  });
});

describe("places and funerals", () => {
  const places = [{ id: "p1", name: "Leitza", googlePlaceId: "ChIJabc" }, { id: "p2", name: "Tanatorio" }];
  const funeral = (location) => ({ type: "funeral", location, times: ["17:00"], rrule: ["never"], date: ["2027-01-05"] });
  const feed = (list) => buildEventsFeed({ now, config: config(list, { info: { places } }) }).feed["@graph"];
  const place = (graph, name) => graph.find((n) => n.name === name && n["@id"].includes("#place-"));

  it("types every listed place as a church, links its map and keeps its Google id as identifier", () => {
    const graph = feed([mass({ rrule: ["su"] }), funeral("p2"), mass({ location: "Plaza", rrule: ["mo"] })]);
    expect(place(graph, "Leitza")).toMatchObject({
      "@type": "CatholicChurch",
      hasMap: "https://www.google.com/maps/search/?api=1&query=Leitza&query_place_id=ChIJabc",
      identifier: { "@type": "PropertyValue", propertyID: "googlePlaceId", value: "ChIJabc" },
    });
    expect(place(graph, "Leitza").sameAs).toBeUndefined();
    expect(place(graph, "Tanatorio")["@type"]).toBe("CatholicChurch");
    expect(place(graph, "Tanatorio").hasMap).toBeUndefined();
    expect(place(graph, "Plaza")["@type"]).toBe("Place"); // free text: not on the listing
  });
  it("publishes the full name of a place, keeping its id on the short name", () => {
    const named = [{ id: "p1", name: "Leitza", fullName: "Parroquia de San Miguel Arcángel", googlePlaceId: "ChIJabc" }];
    const graph = buildEventsFeed({ now, config: config([mass({ rrule: ["su"] })], { info: { places: named } }) }).feed["@graph"];
    const place = graph.find((n) => n["@id"].includes("#place-"));
    expect(place["@id"]).toBe("https://ex.test/events.jsonld#place-leitza");
    expect(place.name).toBe("Parroquia de San Miguel Arcángel");
    expect(place.hasMap).toContain(`query=${encodeURIComponent("Parroquia de San Miguel Arcángel")}&query_place_id=ChIJabc`);
  });
  it("publishes funerals", () => {
    const event = feed([funeral("p1")]).find((n) => n["@type"] === "Event");
    expect(event).toMatchObject({ additionalType: "http://www.wikidata.org/entity/Q7361870", startDate: "2027-01-05T17:00:00+01:00" });
  });
});

describe("imported calendars", () => {
  const at = (p, d, h = "12") => `${p};TZID=Europe/Madrid:${d}T${h}0000`;
  const ics = (...events) => [{ type: "mass", text: ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((lines) => ["BEGIN:VEVENT", "UID:a", ...lines, "SUMMARY:Misa", "LOCATION:Leitza, Navarra", "END:VEVENT"]), "END:VCALENDAR"].join("\r\n") }];
  const one = (start, rule) => eventsFor([], ics([at("DTSTART", start), `RRULE:${rule}`]));

  it("keeps interval, end, cancellations and moves", () => {
    const events = eventsFor([], ics(
      [at("DTSTART", "20270103"), "RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20270228T230000Z", at("EXDATE", "20270117")],
      [at("RECURRENCE-ID", "20270131"), at("DTSTART", "20270131", "13")],
      [at("RECURRENCE-ID", "20270214"), at("DTSTART", "20270214"), "STATUS:CANCELLED"],
    ));
    expect(schedulesOf(events)[0]).toMatchObject({ repeatFrequency: "P2W", byDay: S("Sunday"), startDate: "2027-01-03", endDate: "2027-02-28", exceptDate: ["2027-01-17", "2027-01-31", "2027-02-14"] });
    expect(events.filter((e) => e.startDate).map((e) => e.startDate)).toEqual(["2027-01-31T13:00:00+01:00"]);
  });
  it("turns COUNT into an end date and drops finished series", () => {
    expect(schedulesOf(one("20270104", "FREQ=WEEKLY;COUNT=3"))[0].endDate).toBe("2027-01-18");
    expect(one("20260105", "FREQ=WEEKLY;COUNT=3")).toEqual([]);
  });
  it("second Monday, written either way", () => {
    for (const rule of ["FREQ=MONTHLY;BYDAY=2MO", "FREQ=MONTHLY;BYDAY=MO;BYSETPOS=2"]) {
      expect(schedulesOf(one("20270111", rule))[0]).toMatchObject({ repeatFrequency: "P1M", byDay: "2MO" });
    }
  });
  it("keeps Monday to Friday in one schedule", () => {
    const s = schedulesOf(one("20270104", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"));
    expect(s).toHaveLength(1);
    expect(s[0].byDay).toHaveLength(5);
    expect(scheduleFor({ rrule: ["mo", "tu"], date: ["2027-01-04"] })).toHaveLength(1);
  });
  it("lists dates for a UTC series, whose local time moves with the clocks", () => {
    const events = eventsFor([], ics(["DTSTART:20270103T110000Z", "RRULE:FREQ=WEEKLY"]));
    expect(events.every((e) => e.startDate && !e.eventSchedule)).toBe(true);
  });
  it("lists dates when no schedule can say it", () => {
    const events = one("20270129", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1");
    expect(events.every((e) => e.startDate && !e.eventSchedule)).toBe(true);
    expect(events.map((e) => e.startDate.slice(0, 10)).sort().slice(0, 2)).toEqual(["2027-01-29", "2027-02-26"]);
  });
  it("does not repeat what the editor already says", () => {
    const events = eventsFor([mass({ location: "p1", rrule: ["su"] })], ics([at("DTSTART", "20270103"), "RRULE:FREQ=WEEKLY"]));
    expect(schedulesOf(events)).toHaveLength(1);
  });
});

describe("the listing of places", () => {
  const places = [
    { id: "a1", name: "Leitza", geo: "43.0,-1.9" },
    { id: "a2", name: "Betelu", geo: "42.9,-1.4", address: "Calle 2" },
    { id: "a3", name: "San Pedro" },
    { id: "a4", name: "San  Pedro!" }, // same slug as a3
    { id: "a5", name: "Tanatorio" },
  ];
  const m = (o) => mass({ location: "a1", ...o });
  const build = (list, extra = {}) => buildEventsFeed({ now, config: config(list, { info: { places }, ...extra }) });
  const graphOf = (r) => r.feed["@graph"];
  const placesOf = (r) => graphOf(r).filter((n) => n["@id"].includes("#place-"));

  it("publishes every listed place, also those with no celebration", () => {
    const r = build([m({ rrule: ["su"] })]);
    expect(placesOf(r).map((p) => p.name)).toEqual(["Leitza", "Betelu", "San Pedro", "San  Pedro!", "Tanatorio"]);
    expect(placesOf(r).find((p) => p.name === "Betelu")).toMatchObject({
      "@type": "CatholicChurch", // no celebration there, still a church
      address: { "@type": "PostalAddress", streetAddress: "Calle 2", addressCountry: "ES" },
      geo: { latitude: 42.9, longitude: -1.4 },
      hasMap: "https://www.google.com/maps/search/?api=1&query=42.9,-1.4",
    });
    expect(placesOf(r).every((p) => p["@type"] === "CatholicChurch")).toBe(true);
  });
  it("publishes the places alone when there are no upcoming celebrations, once the calendar is set up", () => {
    const r = build([m({ rrule: ["never"], date: ["2020-01-05"] })]);
    expect(placesOf(r)).toHaveLength(5);
    expect(eventsOf(r)).toEqual([]);
  });
  it("publishes nothing when no calendar was ever set up, or when something was left out", () => {
    expect(build([]).feed).toBeNull();
    expect(build([m({ times: [], rrule: ["su"] })]).feed).toBeNull();
  });
  it("keeps two places with the same slug apart", () => {
    const r = build([mass({ location: "a3", rrule: ["su"], times: ["10:00"] }), mass({ location: "a4", rrule: ["su"], times: ["11:00"] })]);
    const [first, second] = placesOf(r).filter((p) => p.name.startsWith("San"));
    expect(first["@id"]).not.toBe(second["@id"]);
    expect(first["@id"]).toBe("https://ex.test/events.jsonld#place-san-pedro");
    const at = (id) => eventsOf(r).find((e) => e.location["@id"] === id).eventSchedule.startTime;
    expect(at(first["@id"])).toBe("10:00:00");
    expect(at(second["@id"])).toBe("11:00:00");
  });
  it("every Event location and id resolves inside the graph, and ids are unique", () => {
    const r = build([m({ rrule: ["su"], date: ["2027-01-06"] }), mass({ location: "Plaza", rrule: ["mo"] })]);
    const ids = graphOf(r).map((n) => n["@id"]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of eventsOf(r)) expect(ids).toContain(e.location["@id"]);
  });
  it("warns about a location that is not a listed place (free text or a deleted id)", () => {
    const r = build([mass({ location: "k3j2h1xz", rrule: ["su"] })]);
    expect(r.warnings.some((w) => w.includes('"k3j2h1xz" is not a listed place'))).toBe(true);
  });
});

describe("postal addresses", () => {
  it("splits what is safe to split and keeps the rest whole", () => {
    expect(postalAddress("Calle Mayor 3, 31001 Pamplona, Navarra, España")).toEqual({
      "@type": "PostalAddress", streetAddress: "Calle Mayor 3", postalCode: "31001", addressLocality: "Pamplona", addressRegion: "Navarra", addressCountry: "ES",
    });
    expect(postalAddress("Plaza 1")).toEqual({ "@type": "PostalAddress", streetAddress: "Plaza 1", addressCountry: "ES" });
    expect(postalAddress("Plaza 1", "pt").addressCountry).toBe("PT");
    expect(postalAddress("")).toBeUndefined();
    expect(postalAddress(undefined)).toBeUndefined();
  });
});

describe("graph structure", () => {
  const build = (o = {}) => buildEventsFeed({ now, config: config([mass({ rrule: ["su"], date: ["2027-01-06"] })]), ...o });
  const node = (r, type) => r.feed["@graph"].find((n) => n["@type"] === type);

  it("has a publisher, an organizer and a feed that lists everything else", () => {
    const r = build();
    const org = node(r, "Organization");
    expect(org).toMatchObject({ "@id": "https://ex.test/#organization", name: "P", url: "https://ex.test/" });
    const feed = node(r, "DataFeed");
    expect(feed.publisher).toEqual({ "@id": org["@id"] });
    expect(eventsOf(r).every((e) => e.organizer["@id"] === org["@id"])).toBe(true);
    const others = r.feed["@graph"].filter((n) => n["@type"] !== "DataFeed" && n["@type"] !== "Organization").map((n) => n["@id"]);
    expect(feed.dataFeedElement.map((x) => x["@id"]).sort()).toEqual(others.sort());
    expect(feed.temporalCoverage).toBe("2026-12-29/2027-03-29");
  });
  it("keeps dateModified while the content is the same, and moves it when it changes", () => {
    const first = build();
    const later = new Date("2026-12-30T12:00:00Z");
    const same = buildEventsFeed({ now: later, config: config([mass({ rrule: ["su"], date: ["2027-01-06"] })]), previous: first.feed });
    expect(node(same, "DataFeed").dateModified).toBe(node(first, "DataFeed").dateModified);
    expect(node(same, "DataFeed").temporalCoverage).not.toBe(node(first, "DataFeed").temporalCoverage);
    const changed = buildEventsFeed({ now: later, config: config([mass({ rrule: ["su"], times: ["11:00"] })]), previous: first.feed });
    expect(node(changed, "DataFeed").dateModified).toBe(later.toISOString());
  });
});

describe("the last good copy", () => {
  const good = buildEventsFeed({ now, config: config([mass({ rrule: ["su"] })]) }).feed;
  it("is served when it is recent, and dropped when it is old or not a feed", () => {
    expect(lastGoodFeed(good, new Date("2027-01-10T00:00:00Z"))).toBe(good);
    expect(lastGoodFeed(good, new Date("2027-03-01T00:00:00Z"))).toBeNull();
    expect(lastGoodFeed({ "@graph": [] })).toBeNull();
    expect(lastGoodFeed(null)).toBeNull();
    expect(lastGoodFeed("nope")).toBeNull();
  });
});

describe("names and languages", () => {
  it("names an untitled event after its type's label, not the raw id", () => {
    const r = buildEventsFeed({ now, config: config([{ type: "mass", location: "p1", times: ["12:00"], rrule: ["su"] }], { "event-types": { list: [{ id: "mass", label: "Misa" }] } }) });
    expect(eventsOf(r)[0].name).toBe("Misa");
  });
  it("publishes a BCP 47 code, never a guess from the first letters", () => {
    expect(["Español:es", "es", "Gallego", "Portugués", "Inglés", "Euskara", "en-GB"].map(languageCode)).toEqual(["es", "es", "gl", "pt", "en", "eu", "en-GB"]);
    expect(languageCode("Klingon")).toBeUndefined();
    expect(languageCode("")).toBeUndefined();
  });
});
