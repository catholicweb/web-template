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

`location` is the `@id` of a place in the same `@graph`. Its `@type` is `CatholicChurch`, or `Place` when we
cannot tell it is a church. `address`, `geo` and `sameAs` (the Google Maps link, with its place id) are
present when known.

An `Event` is one of two things:
- **Recurring**: has `eventSchedule` (one `Schedule` or a list), and no `startDate`.
- **Single**: has `startDate` (local time with offset) and no `eventSchedule`. It adds to any recurring event.

## Places
**Every place of the site is listed in the `@graph`, also those with no celebration**: a place that no `Event`
points to has no Mass, adoration, confession or funeral scheduled. Such a place is a plain `Place`, because
nothing tells us what kind of building it is. A site whose calendar was never set up publishes no feed at
all (that says nothing about its places), and neither does one where a celebration had to be left out.

## Schedules
All times are `Europe/Madrid`. No end time is published.

| Meaning | Properties |
| --- | --- |
| Monday to Friday | `"repeatFrequency": "P1W"`, `"byDay": ["https://schema.org/Monday", …]` |
| Every 2 weeks on Sunday | `"P2W"`, `byDay`, and `startDate`: one of the Sundays it happens |
| Second Monday of the month | `"P1M"`, `"byDay": "2MO"` |
| First and third Friday | `"P1M"`, `"byDay": ["1FR", "3FR"]` |
| Last Friday | `"P1M"`, `"byDay": "-1FR"` |
| Day 15 of each month | `"P1M"`, `"byMonthDay": 15` |
| Every 2 February | `"P1Y"`, `"byMonth": 2`, `"byMonthDay": 2` |
| Daily | `"P1D"` |

- `2MO` / `-1FR` is the `BYDAY` notation of iCalendar (RFC 5545). `byMonthWeek` is not used.
- `startDate` / `endDate`, when present, are the first and last day the schedule applies (both included).
  With an interval above 1 (`P2W`, `P3M`…), count the interval from `startDate`.
- `exceptDate`: days on which **that schedule** does not happen. A moved celebration is an exception
  plus a single event.

## Updating
- **Each download replaces the previous one.** Download it once a day.
- If the request fails (for example 404), keep your last copy: the feed is withheld when a source
  calendar cannot be read, rather than published incomplete.
- `@id` is stable while type, place, name and notes stay the same (single events: also date and time).

## Known limits
- Rules a schedule cannot express (possible in imported calendars) are listed as single events,
  only for the next 90 days.
- Masses on holy days appear only if they are entered in the calendar: "Sundays and holidays" repeats on Sundays.
- A vigil ("vísperas") repeats on Saturdays; eves of holy days are not inferred.
