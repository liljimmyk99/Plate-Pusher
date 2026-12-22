/**
 * Pure helpers for the workout screen: draft set rows prefilled from a
 * variant's scheme and target load, how logged sets read, and how far an
 * entry has got. Weights stay integer hundredths of a pound throughout.
 */
import type { LoggedSet, SegmentInput, Variant, Workout, WorkoutEntry } from "@/api";
import { supersetName } from "./library";
import { formatDuration, formatPounds, formatWeight, type LoadType } from "./weight";

/** One segment of a set being edited: weight as typed, reps or seconds as typed. To failure, the amount may be empty. */
export type DraftSegment = { weight: string; amount: string; failure?: boolean };

/** A set row that isn't saved yet: pending, saving, or failed with a message. */
export type DraftRow = {
  key: string;
  segments: DraftSegment[];
  status: "pending" | "saving" | "failed";
  error?: string;
  /** The idempotency key, fixed once the row is first sent so a retry never logs twice. */
  clientId?: string;
  /** True once the user changed a value; untouched rows follow the last set done. */
  edited?: boolean;
};

let rowSeq = 0;
/**
 * A key for a new draft row, unique on this page.
 *
 * @returns The key.
 */
export const newRowKey = () => `row-${++rowSeq}`;

/**
 * Whether a variant's sets are timed rather than counted.
 *
 * @param v - The variant.
 * @returns True for duration tracking.
 */
const timed = (v: Pick<Variant, "tracking">) => v.tracking === "duration";

/**
 * The segments a variant plans for one set: one, or each drop step.
 *
 * @param v - The variant.
 * @returns The segments, prefilled with its scheme and target.
 */
export function planSegments(v: Variant): DraftSegment[] {
  if (v.style === "drop") {
    return v.steps.map((s) => ({
      weight: formatPounds(s.target_weight),
      ...(s.to_failure ? { amount: "", failure: true } : { amount: String(s.reps) }),
    }));
  }
  const weight = timed(v) ? "0" : formatPounds(v.target_weight ?? 0);
  if (v.to_failure) return [{ weight, amount: "", failure: true }];
  return [{ weight, amount: String(timed(v) ? (v.target_seconds ?? 60) : (v.reps ?? 10)) }];
}

/**
 * Draft rows for the sets still to do: the scheme's sets minus those logged.
 *
 * @param v - The variant.
 * @param loggedCount - How many of its sets are already logged.
 * @returns The rows, none once every planned set is logged.
 */
export function initialRows(v: Variant, loggedCount: number): DraftRow[] {
  const n = Math.max(v.sets - loggedCount, 0);
  return Array.from({ length: n }, () => ({ key: newRowKey(), segments: planSegments(v), status: "pending" as const }));
}

/**
 * A segment that drops below the last one: the weight step lighter (never below 0), same reps.
 *
 * @param last - The segment to drop from.
 * @param stepHundredths - How much lighter, in hundredths of a pound.
 * @returns The new segment.
 */
export function dropSegment(last: DraftSegment, stepHundredths: number): DraftSegment {
  const w = parseWeightText(last.weight) ?? 0;
  return { ...last, weight: formatPounds(Math.max(w - stepHundredths, 0)) };
}

const WEIGHT_RE = /^(\d{1,5})(?:\.(\d{1,2}))?$/;

/**
 * "135" → 13500, "" → 0; null when unreadable. Never via floats.
 *
 * @param text - The weight as typed.
 * @returns Hundredths of a pound, or null.
 */
export function parseWeightText(text: string): number | null {
  const t = text.trim();
  if (t === "") return 0;
  const m = WEIGHT_RE.exec(t);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

/**
 * Steps a weight text by `delta` hundredths, never below 0.
 *
 * @param text - The weight as typed; unreadable text counts as 0.
 * @param delta - The change, negative to go down.
 * @returns The new weight as text.
 */
export function stepWeightText(text: string, delta: number): string {
  const w = parseWeightText(text) ?? 0;
  return formatPounds(Math.max(w + delta, 0));
}

/**
 * Turns a draft row into segments for the API, or a message saying what to fix.
 *
 * @param row - The draft row.
 * @param v - The variant, for whether its sets are timed.
 * @returns The segments, or the message.
 */
export function rowToSegments(row: DraftRow, v: Pick<Variant, "tracking">): SegmentInput[] | string {
  const out: SegmentInput[] = [];
  for (const s of row.segments) {
    const weight = parseWeightText(s.weight);
    if (weight === null) return "Enter a weight in pounds, such as 135 or 2.5.";
    const amount = Number(s.amount.trim());
    if (s.failure && s.amount.trim() === "") {
      out.push({ weight, to_failure: true });
      continue;
    }
    const failure = s.failure ? { to_failure: true } : {};
    if (!/^\d{1,5}$/.test(s.amount.trim())) return timed(v) ? "Enter the seconds, such as 60." : "Enter the reps, such as 10.";
    if (timed(v)) {
      if (amount < 1) return "Enter the seconds, such as 60.";
      out.push({ weight, seconds: amount, ...failure });
    } else {
      out.push({ weight, reps: amount, ...failure });
    }
  }
  return out;
}

/**
 * The draft segments of a logged set (to put an undone set back as a row).
 *
 * @param s - The logged set.
 * @returns Its segments as editable text.
 */
export function setToSegments(s: LoggedSet): DraftSegment[] {
  return s.segments.map((g) => ({
    weight: formatPounds(g.weight),
    amount: String(g.reps ?? g.seconds ?? ""),
    ...(g.to_failure ? { failure: true } : {}),
  }));
}

/**
 * What the sets still to do take from the one just done: the weights, and the counts except where
 * either side is to failure (that count is never carried on).
 *
 * @param done - The set just done.
 * @param own - What the row to update holds now.
 * @returns The row's new segments, as many as `done` has.
 */
export function followSegments(done: DraftSegment[], own: DraftSegment[]): DraftSegment[] {
  return done.map((d, i) => {
    const o = own[i] ?? d;
    return { ...o, weight: d.weight, amount: o.failure || d.failure ? o.amount : d.amount };
  });
}

/**
 * One segment as text: "135 × 10", "BW + 25 × 8", "60s", "135 × Failure", "135 × 8 (failure)".
 *
 * @param g - The segment.
 * @param load - What its weight means.
 * @returns The label.
 */
export function segmentLabel(g: LoggedSet["segments"][number], load: LoadType): string {
  const timedSet = g.reps == null && (g.seconds != null || g.weight === 0);
  const n = g.seconds != null ? formatDuration(g.seconds) : g.reps;
  const count = g.to_failure ? (n == null ? "Failure" : `${n} (failure)`) : `${n ?? 0}`;
  if (timedSet && g.weight === 0) return count;
  return `${formatWeight(g.weight, load)} × ${count}`;
}

/**
 * A logged set: "135 × 10", or a drop as "12@140 > 10@120 > 8@100".
 *
 * @param s - The logged set.
 * @param load - What its weights mean.
 * @returns The label.
 */
export function setLabel(s: LoggedSet, load: LoadType): string {
  if (s.segments.length > 1) {
    return s.segments
      .map((g) => {
        const n = g.reps ?? (g.seconds != null ? formatDuration(g.seconds) : "");
        return `${n}${g.to_failure ? "F" : ""}@${formatWeight(g.weight, load)}`;
      })
      .join(" > ");
  }
  return s.segments[0] ? segmentLabel(s.segments[0], load) : "";
}

/**
 * "Last: 135 × 10, 10, 9" (one weight), or each set in full; empty with no last time.
 *
 * @param sets - The sets from last time.
 * @param load - What their weights mean.
 * @returns The label.
 */
export function lastTimeLabel(sets: LoggedSet[], load: LoadType): string {
  if (sets.length === 0) return "";
  const single = sets.every((s) => s.segments.length === 1 && s.segments[0].reps != null && !s.segments[0].to_failure);
  const weights = new Set(sets.map((s) => s.segments[0]?.weight));
  if (single && weights.size === 1) {
    return `Last: ${formatWeight(sets[0].segments[0].weight, load)} × ${sets.map((s) => s.segments[0].reps).join(", ")}`;
  }
  return `Last: ${sets.map((s) => setLabel(s, load)).join(", ")}`;
}

/**
 * How many sets the entry plans (all members' sets for a superset), how many are logged, and
 * whether it is complete: skipped, done, or every planned set logged.
 *
 * @param e - The entry.
 * @returns The two counts and `complete`.
 */
export function entryProgress(e: WorkoutEntry): { planned: number; logged: number; complete: boolean } {
  const planned = e.variant ? e.variant.sets : (e.superset?.members ?? []).reduce((n, m) => n + m.variant.sets, 0);
  const logged = e.sets.length;
  return { planned, logged, complete: e.status !== "pending" || (planned > 0 && logged >= planned) };
}

/**
 * The entry to open on resume: the first pending one not yet complete, else the last.
 *
 * @param w - The workout.
 * @returns The entry's index.
 */
export function firstOpenEntry(w: Workout): number {
  const i = w.entries.findIndex((e) => e.status === "pending" && !entryProgress(e).complete);
  return i >= 0 ? i : Math.max(w.entries.length - 1, 0);
}

/**
 * The load type of one of the entry's variants (its variation's: weighted, BW, assisted).
 *
 * @param e - The entry.
 * @param variantId - The variant to look up.
 * @returns Its load type; the entry's own variant's, then "weighted", when it isn't found.
 */
export function entryLoad(e: WorkoutEntry, variantId: string): LoadType {
  const v = e.variant?.id === variantId ? e.variant : e.superset?.members.find((m) => m.variant.id === variantId)?.variant;
  return v?.load ?? e.variant?.load ?? "weighted";
}

/**
 * The entry's one-line name: the display name ("Curl · Incline bench"), or "Curl + Pushdown" for a
 * superset.
 *
 * @param e - The entry.
 * @returns The name.
 */
export function entryName(e: WorkoutEntry): string {
  if (e.variant) return e.variant.display_name;
  return e.superset ? supersetName(e.superset) : "";
}

/**
 * Time since a timestamp: "18:24", or "1:05:09" from an hour.
 *
 * @param startedAt - When it started, if known.
 * @param now - The current time in epoch milliseconds.
 * @returns The label, or an empty string without a start.
 */
export function elapsedLabel(startedAt: string | undefined, now: number): string {
  if (!startedAt) return "";
  const secs = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

/**
 * A superset entry's rounds: the planned number (the most sets any member plans), any extra rounds
 * already logged, and the first round still missing a member's set.
 *
 * @param e - The superset entry.
 * @returns The number of rounds, whether each is done, and the current round's number (the last
 *   when all are done).
 */
export function supersetRounds(e: WorkoutEntry): { total: number; done: boolean[]; current: number } {
  const members = e.superset?.members ?? [];
  const planned = Math.max(0, ...members.map((m) => m.variant.sets));
  const loggedMax = Math.max(0, ...e.sets.map((s) => s.round_number ?? 0));
  const total = Math.max(planned, loggedMax, 1);
  const done = Array.from({ length: total }, (_, i) =>
    members.every((m) => e.sets.some((s) => s.variant_id === m.variant.id && s.round_number === i + 1)),
  );
  const open = done.findIndex((d) => !d);
  return { total, done, current: open >= 0 ? open + 1 : total };
}
