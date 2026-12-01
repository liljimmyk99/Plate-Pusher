import type { ImportCommit, ImportName, ImportReview, ImportResolution } from "@/api";

/**
 * The user's answer for one name in review, before it is sent. `same` maps the
 * name to an existing exercise (saved as an alias), `new` creates an exercise.
 */
export interface Choice {
  action?: "same" | "new";
  exerciseId?: string;
  muscleGroupId?: string;
  variationId?: string;
}

export type Choices = Record<string, Choice>;

/** A name needs an answer when it is similar or new (exact and alias matches don't). */
export function needsAnswer(n: ImportName): boolean {
  return n.kind === "similar" || n.kind === "new";
}

/** Whether the choice is complete: `same` knows its exercise, `new` its muscle group. */
export function isAnswered(c: Choice | undefined): boolean {
  if (!c?.action) return false;
  return c.action === "same" ? Boolean(c.exerciseId) : Boolean(c.muscleGroupId);
}

/** The names still to decide, similar ones first (they are the review questions). */
export function pendingNames(names: ImportName[], choices: Choices): ImportName[] {
  return names.filter((n) => needsAnswer(n) && !isAnswered(choices[n.name]));
}

/** What a file will create, for the summary and the Import button. */
export function previewCounts(review: ImportReview) {
  const ok = review.rows.filter((r) => r.status === "ok");
  const workouts = review.needs_date
    ? ok.length > 0
      ? 1
      : 0
    : new Set(ok.map((r) => `${r.date ?? ""}\u0000${r.routine ?? ""}`)).size;
  const sets = ok.reduce((n, r) => n + r.members.reduce((m, mem) => m + mem.sets.length, 0), 0);
  return {
    workouts,
    sets,
    similar: review.names.filter((n) => n.kind === "similar").length,
    created: review.names.filter((n) => n.kind === "new").length,
    problems: review.rows.length - ok.length,
  };
}

/** The commit body for the answers given. */
export function buildCommit(review: ImportReview, choices: Choices, file: { date: string; routine: string }): ImportCommit {
  const resolutions: ImportResolution[] = [];
  for (const n of review.names) {
    const c = choices[n.name];
    if (needsAnswer(n)) {
      if (!isAnswered(c)) continue;
      resolutions.push(
        c!.action === "same"
          ? { name: n.name, action: "same", exercise_id: c!.exerciseId, variation_id: c!.variationId }
          : { name: n.name, action: "new", muscle_group_id: c!.muscleGroupId },
      );
    } else if (c?.variationId) {
      // An exact or alias match only picks a variation.
      resolutions.push({ name: n.name, action: "same", variation_id: c.variationId });
    }
  }
  const body: ImportCommit = { resolutions };
  if (review.needs_date) {
    body.date = file.date;
    if (file.routine.trim()) body.routine = file.routine.trim();
  }
  return body;
}
