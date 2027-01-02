// Recurrence vocabulary of the editor's `rrule` tokens that more than one module reads.
// Pure and browser-safe (no node / vue imports): the build (feed, ICS, SEO) and the page
// (calendar-view) must agree on what "last week" or "summer" mean.

// --- Week of the month ------------------------------------------------------------------
// `week1`..`week5` are the nth occurrence of a weekday in the month (days 1-7 -> 1, 8-14 -> 2...).
// `weeklast` is the last occurrence (the last 7 days of the month), which is the RFC 5545 "-1".
// It is not `week5`: the 5th occurrence only exists in some months, the last one always does.
export const WEEK_LAST = -1;
const WEEK_TOKEN = /^week([1-5]|last)$/i;

/** "WEEK2" / "week2" -> 2, "WEEKLAST" / "weeklast" -> -1, anything else -> null. */
export function weekOrdinal(token) {
  const m = WEEK_TOKEN.exec(String(token ?? "").trim());
  if (!m) return null;
  return m[1].toLowerCase() === "last" ? WEEK_LAST : Number(m[1]);
}

export const isWeekToken = (token) => weekOrdinal(token) !== null;

export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Does day `d` of month `m` (1-12) of year `y` fall in one of the `ordinals` ([1..5 | -1])? No ordinals: every week. */
export function inMonthWeeks(y, m, d, ordinals) {
  if (!ordinals?.length) return true;
  const nth = Math.ceil(d / 7);
  const last = d + 7 > daysInMonth(y, m);
  return ordinals.some((n) => (n === WEEK_LAST ? last : n === nth));
}

// --- Seasons ------------------------------------------------------------------------------
// "Horario de verano" / "horario de invierno" are the parish's own timetables, not the clock
// change. Summer is July and August; winter is every other month. With both ticked (or none)
// the event is not limited to a season.
export const SEASON_MONTHS = {
  summer: [7, 8],
  winter: [1, 2, 3, 4, 5, 6, 9, 10, 11, 12],
};

/** The editor's rrule value (array, or one "mo,tu" string) as lowercase tokens. */
export const rruleTokens = (rrule) =>
  (Array.isArray(rrule) ? rrule : rrule ? [rrule] : [])
    .join(",")
    .toLowerCase()
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

const seasonsIn = (tokens) => Object.keys(SEASON_MONTHS).filter((s) => tokens.includes(s));

/** "summer" | "winter" when the tokens name exactly one season, else null. */
export function seasonOf(tokens) {
  const found = seasonsIn(tokens);
  return found.length === 1 ? found[0] : null;
}

/** The months (1-12) the tokens limit the event to, or null when they do not. */
export function seasonMonths(tokens) {
  const season = seasonOf(tokens);
  return season ? SEASON_MONTHS[season] : null;
}

// --- Holy days ----------------------------------------------------------------------------
// `fe` ("Festivos") = every day of the site's list of holy days, `ve` ("Vísperas") = the eve of each one.
// Neither means a weekday: "Sábados y vísperas" is `sa` + `ve`, "Domingos y festivos" is `su` + `fe`.
// The list is the parish's own (it depends on the diocese, the town's patron and the year), so it is
// entered in the editor (config.calendar.holydays, a list of YYYY-MM-DD) and never guessed.
export const HOLY_DAY = "fe";
export const HOLY_EVE = "ve";
export const isHolyToken = (token) => token === HOLY_DAY || token === HOLY_EVE;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86400000;

/** "2027-08-15" or the editor's legacy "15/08/2027" -> "2027-08-15"; anything else (or an impossible date) -> null. */
function toIsoDay(value) {
  const s = String(value ?? "").trim();
  const legacy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  const iso = legacy ? `${legacy[3]}-${legacy[2].padStart(2, "0")}-${legacy[1].padStart(2, "0")}` : s;
  const m = ISO_DAY.exec(iso);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.toISOString().slice(0, 10) === iso ? iso : null;
}

const shiftDay = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The site's holy days and their eves, as sorted ISO days: { days, eves }. Invalid values are dropped. */
export function holyDays(config) {
  const raw = config?.calendar?.holydays;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const days = [...new Set(list.map(toIsoDay).filter(Boolean))].sort();
  return { days, eves: [...new Set(days.map((d) => shiftDay(d, -1)))].sort() };
}

/** The days (ISO, sorted) the holy tokens among `tokens` stand for: `fe` the holy days, `ve` their eves. */
export function holyDatesFor(tokens, holy) {
  const out = new Set();
  if (tokens.includes(HOLY_DAY)) holy.days.forEach((d) => out.add(d));
  if (tokens.includes(HOLY_EVE)) holy.eves.forEach((d) => out.add(d));
  return [...out].sort();
}
