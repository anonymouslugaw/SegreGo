import { TIMEZONE } from "../config";

// Business dates are Manila dates, never the phone's or server's local date (RULES.md §6.5).

const isoDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Today's date in Manila as "YYYY-MM-DD". */
export function manilaToday(now: Date = new Date()): string {
  return isoDateFormatter.format(now);
}

/**
 * Formats a moment for display in Manila time. Strings may be ISO timestamps or
 * "YYYY-MM-DD" dates; a bare date is read as that calendar day, not UTC midnight.
 */
export function formatManila(
  value: string | number | Date,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" },
  locale = "en-PH",
): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`formatManila: not a valid date: ${String(value)}`);
  }
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: TIMEZONE }).format(date);
}

function toDate(value: string | number | Date): Date {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    // Noon Manila keeps the calendar day the same whatever the formatter does
    return new Date(`${value}T12:00:00+08:00`);
  }
  return new Date(value);
}

/** ISO weekday of a "YYYY-MM-DD" calendar date: 1 = Monday ... 7 = Sunday (routes.collection_days). */
export function isoWeekday(date: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`isoWeekday: expected YYYY-MM-DD, got ${date}`);
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
  return day === 0 ? 7 : day;
}
