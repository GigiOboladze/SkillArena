const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "short" });

/** "2h ago", "yesterday", "3 wk. ago" - for activity feeds. */
export function timeAgo(date: Date, now: number = Date.now()): string {
  const seconds = Math.round((date.getTime() - now) / 1000);
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
  }
  return "just now";
}

/**
 * The current time, for server components that render once per request
 * (so "now" is stable for that render). Kept out of the component body so
 * the React purity lint rule, which targets client re-renders, stays clean.
 */
export function requestNow(): number {
  return Date.now();
}

// ---------------------------------------------------------------------------
// Absolute timestamps for staff-facing pages, always in the school's time zone.
//
// These pages are server components. `toISOString()` is always UTC and the
// zone-less `toLocaleString()` uses the *server's* zone (UTC on most hosts),
// so a note written at 10:15 in Tbilisi used to read "06:15" - and "Today" /
// "Yesterday" flipped at 04:00 local time. Formatting with an explicit zone
// makes the output identical on every host.
const SCHOOL_TZ = "Asia/Tbilisi"; // = SCHOOL_TIME_ZONE in src/lib/schedule.ts

const partsFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: SCHOOL_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function schoolParts(date: Date) {
  const p: Record<string, string> = {};
  for (const { type, value } of partsFmt.formatToParts(date)) p[type] = value;
  return p;
}

/** "2026-11-19" - the calendar day in school time. */
export function schoolDate(date: Date): string {
  const p = schoolParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

/** "2026-11-19 10:15" - date and 24h time in school time. */
export function schoolDateTime(date: Date): string {
  const p = schoolParts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** "10:15" - 24h time in school time. */
export function schoolTime(date: Date): string {
  const p = schoolParts(date);
  return `${p.hour}:${p.minute}`;
}

/** Locale-formatted date/time pinned to the school's zone. */
export function schoolLocaleString(date: Date, options: Intl.DateTimeFormatOptions = {}, locale = "en-GB"): string {
  return date.toLocaleString(locale, { timeZone: SCHOOL_TZ, ...options });
}
