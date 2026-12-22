import type { ImportCommit, ImportName, ImportReview, ImportResolution } from "@/api";

/**
 * The user's answer for one name in review, before it is sent. `same` maps the
 * name to an existing exercise (saved as an alias), `new` creates an exercise.
 */
export interface Choice {
  action?: "same" | "new";
  exerciseId?: string;
  /** A new exercise's muscle groups (one or more, all equal). */
  muscleGroupIds?: string[];
  variationId?: string;
  /** A new variation to create on the exercise, typed inline. Set instead of `variationId`. */
  variationName?: string;
  /**
   * The exercise's only variation has no name, so a new variation names it
   * too (`existingVariationName`), as when adding a variation.
   */
  namesExisting?: boolean;
  existingVariationName?: string;
}

export type Choices = Record<string, Choice>;

/**
 * A name needs an answer when it is similar or new (exact and alias matches don't).
 *
 * @param n - The name in the file.
 * @returns Whether review asks about it.
 */
export function needsAnswer(n: ImportName): boolean {
  return n.kind === "similar" || n.kind === "new";
}

/**
 * Whether the choice is complete: `same` knows its exercise, `new` at least one muscle group.
 *
 * @param c - The answer so far, if any.
 * @returns Whether it can be sent.
 */
export function isAnswered(c: Choice | undefined): boolean {
  if (!c?.action) return false;
  return c.action === "same" ? Boolean(c.exerciseId) : Boolean(c.muscleGroupIds?.length);
}

/**
 * The names still to decide, in the file's order.
 *
 * @param names - The names in the file.
 * @param choices - The answers so far.
 * @returns The names without a complete answer.
 */
export function pendingNames(names: ImportName[], choices: Choices): ImportName[] {
  return names.filter((n) => needsAnswer(n) && !isAnswered(choices[n.name]));
}

/**
 * The names whose "New variation…" is chosen but not named yet, or whose exercise's unnamed
 * variation still needs a name (they block Import).
 *
 * @param names - The names in the file.
 * @param choices - The answers so far.
 * @returns Those names.
 */
export function unnamedVariations(names: ImportName[], choices: Choices): ImportName[] {
  return names.filter((n) => {
    const c = choices[n.name];
    if (c?.variationName === undefined) return false;
    if (needsAnswer(n) && c.action !== "same") return false;
    return c.variationName.trim() === "" || (c.namesExisting === true && !c.existingVariationName?.trim());
  });
}

/**
 * The variation part of a `same` resolution: a new name (naming the unnamed one too), or an
 * existing id.
 *
 * @param c - The answer.
 * @returns The fields to add, none when no variation was chosen.
 */
function variationOf(c: Choice): Pick<ImportResolution, "variation_id" | "variation_name" | "existing_variation_name"> {
  if (c.variationName !== undefined && c.variationName.trim() !== "") {
    const existing = c.namesExisting ? c.existingVariationName?.trim() : undefined;
    return { variation_name: c.variationName.trim(), ...(existing ? { existing_variation_name: existing } : {}) };
  }
  return c.variationId ? { variation_id: c.variationId } : {};
}

/**
 * What a file will create, for the summary and the Import button.
 *
 * @param review - The import's review.
 * @returns The counts; only rows that are ready count as workouts and sets.
 */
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
    problems: review.rows.filter((r) => r.status === "problem").length,
    skipped: review.rows.filter((r) => r.status === "skipped").length,
  };
}

/** Also save one imported workout as a routine. `from` picks the workout when the file has several. */
export interface SaveRoutineChoice {
  name: string;
  groupId: string | null;
  from?: { date: string; routine: string };
}

/**
 * The workouts a file will create, in file order (date and the label they were imported under).
 * Empty when review asks for the date: the file is one workout then.
 *
 * @param review - The import's review.
 * @returns Each workout once.
 */
export function workoutsOf(review: ImportReview): { date: string; routine: string }[] {
  if (review.needs_date) return [];
  const seen = new Set<string>();
  const out: { date: string; routine: string }[] = [];
  for (const r of review.rows) {
    if (r.status !== "ok" || !r.date) continue;
    const key = `${r.date}\u0000${r.routine ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ date: r.date, routine: r.routine ?? "" });
    }
  }
  return out;
}

/**
 * The resolutions for the answers given (shared by the import review and the share review).
 *
 * @param names - The names in the file.
 * @param choices - The answers so far.
 * @returns The resolutions; unanswered names are left out.
 */
export function buildResolutions(names: ImportName[], choices: Choices): ImportResolution[] {
  const resolutions: ImportResolution[] = [];
  for (const n of names) {
    const c = choices[n.name];
    if (needsAnswer(n)) {
      if (!isAnswered(c)) continue;
      resolutions.push(
        c!.action === "same"
          ? { name: n.name, action: "same", exercise_id: c!.exerciseId, ...variationOf(c!) }
          : { name: n.name, action: "new", muscle_group_ids: c!.muscleGroupIds ?? [] },
      );
    } else if (c) {
      // An exact or alias match only picks (or names) a variation.
      const v = variationOf(c);
      if (v.variation_id || v.variation_name) resolutions.push({ name: n.name, action: "same", ...v });
    }
  }
  return resolutions;
}

/**
 * The commit body for the answers given.
 *
 * @param review - The import's review.
 * @param choices - The answers so far.
 * @param file - The date and routine typed for a file without dates.
 * @param saveRoutine - The routine to save too, if asked.
 * @returns The request body.
 */
export function buildCommit(
  review: ImportReview,
  choices: Choices,
  file: { date: string; routine: string },
  saveRoutine?: SaveRoutineChoice,
): ImportCommit {
  const resolutions = buildResolutions(review.names, choices);
  const body: ImportCommit = { resolutions };
  if (review.needs_date) {
    body.date = file.date;
    if (file.routine.trim()) body.routine = file.routine.trim();
  }
  if (saveRoutine) {
    body.save_routine = { name: saveRoutine.name.trim() };
    if (saveRoutine.groupId) body.save_routine.group_id = saveRoutine.groupId;
    if (saveRoutine.from) {
      body.save_routine.from_date = saveRoutine.from.date;
      if (saveRoutine.from.routine) body.save_routine.from_routine = saveRoutine.from.routine;
    }
  }
  return body;
}
