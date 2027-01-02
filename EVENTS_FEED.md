# Events feed (`/events.jsonld`)

Mass, adoration, confession and funeral times of one site, as [schema.org](https://schema.org) JSON-LD.

## Events
`additionalType` is exactly one of these [Wikidata](https://www.wikidata.org) items:

| Celebration | `additionalType` |
| --- | --- |
| Mass | `http://www.wikidata.org/entity/Q132612` |
| Eucharistic adoration | `http://www.wikidata.org/entity/Q1059575` |
| Confession | `http://www.wikidata.org/entity/Q14955083` |
| Funeral | `http://www.wikidata.org/entity/Q7361870` |

The feed is one `DataFeed` (`dateModified`: the last time the content changed; `temporalCoverage`: the period the
single dated events cover; `dataFeedElement`: every place and event in it), published by the site's `Organization`
(`publisher` of the feed and `organizer` of each event; the same `@id` as in the site's pages).

`location` is the `@id` of a place in the same `@graph`. Every place of the site's listing is a `CatholicChurch`
(church, chapel or shrine); a location written as free text, which is not on the listing, is a plain `Place`.
When known, a place has `address` (`PostalAddress`), `geo`, `hasMap` (a Google Maps link) and `identifier` (its
Google place id, as a `PropertyValue` with `propertyID` `googlePlaceId`).

An `Event` is one of these:
- **Recurring**: has `eventSchedule` (one `Schedule` or a list), and no `startDate`. It may also have a
  `holyDaySchedule` (see [Holy days](#holy-days)).
- **Single**: has `startDate` (local time with offset) and no `eventSchedule`. It adds to any recurring event,
  unless it has a `superEvent` (see [Holy days](#holy-days)).

## Places
**Every place of the site is listed in the `@graph`, also those with no celebration**: a place that no `Event`
points to has no Mass, adoration, confession or funeral scheduled. A site whose calendar was never set up publishes no feed at
all (that says nothing about its places), and neither does one where a celebration had to be left out.

## Schedules
All times are `Europe/Madrid`. No end time is published.

| Meaning | Properties |
| --- | --- |
| Monday to Friday | `"repeatFrequency": "P1W"`, `"byDay": ["https://schema.org/Monday", …]` |
| Every 2 weeks on Sunday | `"P2W"`, `byDay`, and `startDate`: one of the Sundays it happens |
| Second Monday of the month | `"P1M"`, `"byDay": "2MO"` |
| First and third Friday | `"P1M"`, `"byDay": ["1FR", "3FR"]` |
| Last Friday (the last 7 days of the month) | `"P1M"`, `"byDay": "-1FR"` |
| Summer timetable (July and August) | `"P1W"`, `byDay`, `"byMonth": [7, 8]`, plus `name` and `identifier` (see below) |
| Day 15 of each month | `"P1M"`, `"byMonthDay": 15` |
| Every 2 February | `"P1Y"`, `"byMonth": 2`, `"byMonthDay": 2` |
| Daily | `"P1D"` |

- `2MO` / `-1FR` is the `BYDAY` notation of iCalendar (RFC 5545). `byMonthWeek` is not used.
- **Summer / winter timetables.** A celebration with a different time in summer has one `Schedule` per timetable
  (they do not replace each other: add them up). Summer is `byMonth: [7, 8]` (July and August), winter is
  the other ten months. The schedule has a `name` (`Summer schedule` / `Winter schedule`) for people and an
  `identifier` (`PropertyValue`, `propertyID` `season`, `value` `summer` | `winter`) to read by machine. It is
  the parish's own timetable, not the clock change. `byMonth` is the normative part.
- `startDate` / `endDate`, when present, are the first and last day the schedule applies (both included).
  With an interval above 1 (`P2W`, `P3M`…), count the interval from `startDate`.
- `exceptDate`: days on which **that schedule** does not happen. A moved celebration is an exception
  plus a single event.

## Holy days
Some celebrations happen on the parish's holy days (solemnities, feasts, holy days of obligation) and on their eves,
and the days change with the year, the diocese and the town. They are published so that a reader that knows about
them gets the schedule, and every other reader gets plain dated events.

- **`holyDaySchedule`**: a `Schedule` (or a list) on the recurring event, next to `eventSchedule`. It has
  `"repeatFrequency": "P1D"` and a `byDay` that is the `@id` of a `DayOfWeek` node in the same `@graph`:
  `…/events.jsonld#HolyDay` (the holy days) or `…/events.jsonld#HolyDayEve` (the evening before each one). Both can be
  in one `byDay` list. The rest (`startTime`, `exceptDate`, `byMonth` for a summer / winter timetable…) is as in any
  schedule. It is a separate key on purpose: a reader that expands `eventSchedule` without knowing `HolyDay` would
  otherwise read "every day".
- **The `HolyDay` / `HolyDayEve` node** has a `name`, a `description` and `date`: the days it stands for (only the
  ones still to come, `YYYY-MM-DD`). The schedule applies on each of them. The node is not a celebration: it is not in
  `dataFeedElement`.
- **Dated copies.** For the next 90 days every holy day of the schedule is also published as a single event
  (`startDate`) whose `superEvent` is the event that has the `holyDaySchedule`. **A reader that expands
  `holyDaySchedule` must skip the single events that have that `superEvent`**: they are the same celebrations. A reader
  that does not know the schedule uses them as any single event.
- A holy day that falls on a day the same event already has at that time (a holy Sunday, for an event that
  also repeats on Sundays) is one celebration: it is not published again as a dated copy.
- `exceptDate` on a `holyDaySchedule` removes that day from the schedule and from the dated copies.
- The terms `holyDaySchedule` and `date` are defined in the feed's `@context`. The context is a plain
  `"https://schema.org"` when the feed has no holy days.
- Holy days are **not** inferred from weekdays: an event that repeats on Sundays does not happen on a holy Monday,
  and a Monday-to-Friday event does happen on a holy Wednesday, unless the calendar says otherwise (`exceptDate`).

## Updating
- **Each download replaces the previous one.** Download it once a day.
- If the request fails, keep your last copy.
- When a source calendar cannot be read (or the build fails), the feed is **not rebuilt incomplete**: the copy
  published last time stays up, with its old `dateModified` and `temporalCoverage`, for at most 30 days. After that
  the request returns 404 rather than an outdated list.
- `dateModified` changes only when the content does, so an unchanged `dateModified` means "nothing new".
- `@id` is stable while type, place, name and notes stay the same (single events: also date and time).

## Known limits
- Rules a schedule cannot express (possible in imported calendars) are listed as single events,
  only for the next 90 days.
- Masses on holy days appear only if the calendar event says so (recurrence "Festivos"). The site's list of holy
  days is entered by hand (Eventos > Festivos): it is not worked out from the liturgical calendar.
- A vigil on Saturday is the recurrence "Sáb" plus "Vísperas". "Vísperas" alone is the eve of each holy day.
- Until a site has its list of holy days, its "Festivos" / "Vísperas" events publish nothing for those days (the
  build prints a warning).
