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
