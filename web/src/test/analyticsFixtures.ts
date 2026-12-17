/** Generic analytics fixtures (no personal data), built around this week. */
import type { Frequency, PersonalRecord, WeeklyAnalytics } from "@/api";
import { addDays, localToday, weekStartOf } from "@/lib/dates";

export const thisMonday = () => weekStartOf(localToday());

/** n weeks ending this week; volumes and reps per week, oldest first. */
export function weekly(rows: { volume: number; reps: number; workouts?: number; groups?: { name: string; volume: number }[] }[]): WeeklyAnalytics {
  const start = addDays(thisMonday(), -7 * (rows.length - 1));
  return {
    weeks: rows.map((r, i) => {
      const ws = addDays(start, 7 * i);
      return {
        week_start: ws,
        week_end: addDays(ws, 6),
        workouts: r.workouts ?? 0,
        sets: r.reps > 0 ? 1 : 0,
        reps: r.reps,
        volume: r.volume,
        muscle_groups: (r.groups ?? []).map((g, j) => ({
          muscle_group_id: `mg${j}`,
          name: g.name,
          deprecated: false,
          sets: 1,
          reps: 1,
          volume: g.volume,
        })),
      };
    }),
    workouts: [],
  };
}

export function frequency(over: Partial<Frequency> & { workouts?: number[] } = {}): Frequency {
  const counts = over.workouts ?? [3, 3, 1];
  const start = addDays(thisMonday(), -7 * (counts.length - 1));
  const weeks = counts.map((n, i) => {
    const ws = addDays(start, 7 * i);
    return { week_start: ws, week_end: addDays(ws, 6), workouts: n, days_trained: n };
  });
  return {
    goal: 3,
    goal_streak: 2,
    this_week: weeks[weeks.length - 1],
    weeks,
    muscle_group_streaks: [
      { muscle_group_id: "mg0", name: "Chest", deprecated: false, streak: 4, trained_this_week: true, last_trained: localToday() },
      { muscle_group_id: "mg1", name: "Legs", deprecated: false, streak: 0, trained_this_week: false, last_trained: null },
    ],
    ...over,
  };
}

export function pr(over: Partial<PersonalRecord> = {}): PersonalRecord {
  return {
    kind: "heaviest",
    scope: "variation",
    exercise_id: "e-bench",
    exercise_name: "Bench",
    variation_id: "bench-std",
    display_name: "Bench",
    shown_variation_name: null,
    load: "weighted",
    variant_id: null,
    variant_label: null,
    workout_id: "w1",
    date: localToday(),
    value: 14000,
    weight: null,
    previous: 13500,
    ...over,
  };
}
