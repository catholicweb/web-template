# Events feed (`/events.jsonld`)

Mass, adoration and confession times of one site, as [schema.org](https://schema.org) JSON-LD.

## Rules
- One `Event` = one celebration at one place, date and time. There are **no recurrence rules** to expand.
- The feed is **complete** for the dates in `DataFeed.temporalCoverage` (`from/to`, both included, 90 days).
  A celebration that is not listed in that range is not scheduled (cancelled ones are simply absent).
  Outside the range nothing is said.
- `additionalType` is exactly one of:
  - `https://parroquia.app/ns/event-type#mass`
  - `https://parroquia.app/ns/event-type#adoration`
  - `https://parroquia.app/ns/event-type#confessions`
- `startDate` is local time of Europe/Madrid with its offset. No end time is published.
- `location` is the `@id` of a `Place` in the same `@graph`. `address` and `geo` are present when known.
- `@id` is stable between builds for the same type, place, date and time.
- **Each download replaces the previous one.** Download it once a day.
- If the request fails (for example 404), keep your last copy: the feed is withheld when a source
  calendar cannot be read, rather than published incomplete.

## Known limits
- Masses on holy days appear only if they are entered in the calendar: "Sundays and holidays" repeats on Sundays.
- A vigil ("vísperas") repeats on Saturdays; eves of holy days are not inferred.
