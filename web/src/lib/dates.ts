/**
 * Dates on screen. Calendar dates are `YYYY-MM-DD` with no time zone; a
 * timestamp (created/modified) is shown in the device's local time. Never
 * derive a calendar date with toISOString() (it is UTC).
 */

/** Today's local calendar date as YYYY-MM-DD. */
export function localToday(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * A month and day (MM-DD) in the device's current year, as YYYY-MM-DD; null
 * when that day doesn't exist this year (02-29 outside a leap year).
 */
export function thisYearDate(monthDay: string, now = new Date()): string | null {
  const m = /^(\d{2})-(\d{2})$/.exec(monthDay);
  if (!m) return null;
  const y = now.getFullYear();
  const d = new Date(y, Number(m[1]) - 1, Number(m[2]));
  if (d.getMonth() !== Number(m[1]) - 1 || d.getDate() !== Number(m[2])) return null;
  return `${y}-${m[1]}-${m[2]}`;
}

const parseDate = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d);
};

const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** A timestamp as a short local date: "Nov 2". */
export function shortDate(timestamp: string | undefined): string {
  if (!timestamp) return "";
  const t = new Date(timestamp);
  return Number.isNaN(t.getTime()) ? "" : short.format(t);
}

/** "never done", "done today", "done yesterday", "done 3 days ago", "done Oct 12". */
export function lastDoneLabel(date: string | null | undefined, today = localToday()): string {
  if (!date) return "never done";
  const days = Math.round((parseDate(today).getTime() - parseDate(date).getTime()) / 86_400_000);
  if (days <= 0) return "done today";
  if (days === 1) return "done yesterday";
  if (days < 14) return `done ${days} days ago`;
  return `done ${short.format(parseDate(date))}`;
}

/** "Nov 2", with the year when it isn't this one: "Nov 2, 2025". */
export function dayLabel(date: string, today = localToday()): string {
  const day = short.format(parseDate(date));
  return date.slice(0, 4) === today.slice(0, 4) ? day : `${day}, ${date.slice(0, 4)}`;
}

/** The Monday on or before a calendar date, as YYYY-MM-DD. */
export function weekStartOf(date: string): string {
  const d = parseDate(date);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localToday(d);
}

/** Adds days to a calendar date. */
export function addDays(date: string, days: number): string {
  const d = parseDate(date);
  d.setDate(d.getDate() + days);
  return localToday(d);
}

const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const dow = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const longDay = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric" });
const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

/** "This week", "Last week", or "Nov 16–22" / "Dec 29–Jan 4". */
export function weekLabel(start: string, end: string, today = localToday()): string {
  const thisWeek = weekStartOf(today);
  if (start === thisWeek) return "This week";
  if (start === addDays(thisWeek, -7)) return "Last week";
  const s = parseDate(start);
  const e = parseDate(end);
  return s.getMonth() === e.getMonth() ? `${monthDay.format(s)}–${e.getDate()}` : `${monthDay.format(s)}–${monthDay.format(e)}`;
}

/** "Wed" for a calendar date. */
export function dowLabel(date: string): string {
  return dow.format(parseDate(date));
}

/** The day of the month of a calendar date. */
export function dayOfMonth(date: string): number {
  return parseDate(date).getDate();
}

/** "Wednesday, Nov 25, 2026". */
export function longDateLabel(date: string): string {
  return longDay.format(parseDate(date));
}

/** A timestamp's local time: "6:05 PM". */
export function timeLabel(timestamp: string | null | undefined): string {
  if (!timestamp) return "";
  const t = new Date(timestamp);
  return Number.isNaN(t.getTime()) ? "" : clock.format(t);
}

/** Whole minutes between two timestamps: "52 min" (empty if unknown). */
export function durationLabel(start: string | null | undefined, end: string | null | undefined): string {
  if (!start || !end) return "";
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "";
  return `${Math.max(1, Math.round(ms / 60_000))} min`;
}
