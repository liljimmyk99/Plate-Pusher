import type { WeekProgress } from "@/api";

/**
 * "2 of 3", or "3 of 3 ✓" once the weekly goal is met.
 *
 * @param w - The week's workout count and goal.
 * @returns The label.
 */
export function goalProgress(w: Pick<WeekProgress, "workouts" | "goal">): string {
  return w.workouts >= w.goal ? `${w.workouts} of ${w.goal} ✓` : `${w.workouts} of ${w.goal}`;
}
