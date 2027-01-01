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

An `Event` is one of two things:
- **Recurring**: has `eventSchedule` (one `Schedule` or a list), and no `startDate`.
- **Single**: has `startDate` (local time with offset) and no `eventSchedule`. It adds to any recurring event.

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
- Masses on holy days appear only if they are entered in the calendar: "Sundays and holidays" repeats on Sundays.
- A vigil ("vísperas") repeats on Saturdays; eves of holy days are not inferred.
