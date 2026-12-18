import type { Exercise, ExercisePageData } from "@/api";

// shortcut: M7 shim, replaced by #228–#232. The screens still read tracking,
// load and notes as one value per exercise and a primary muscle group; these
// read them from the M7 shapes until each screen is redrawn.

/** The first variation's tracking, load and notes (#228, #229). */
export const exTracking = (e: Pick<Exercise, "variations">) => e.variations[0]?.tracking ?? "weight_reps";
export const exLoad = (e: Pick<Exercise, "variations">) => e.variations[0]?.load ?? "weighted";
export const exNotes = (e: Pick<Exercise, "variations">) => e.variations[0]?.notes ?? null;

/** The first muscle group as the old primary, the rest as secondaries (#228). */
export const primaryGroup = (e: Pick<Exercise, "muscle_group_ids">): string | null => e.muscle_group_ids[0] ?? null;
export const secondaryGroups = (e: Pick<Exercise, "muscle_group_ids">) => e.muscle_group_ids.slice(1);

/** A variation name where the old UI showed one ("Standard" when hidden) (#229–#231). */
export const variationLabel = (v: { shown_variation_name: string | null }) => v.shown_variation_name ?? "Standard";
export const variationName = (v: { name: string | null }) => v.name ?? "Standard";

/** Every variant on the exercise page, flattened from its variation rows (#229). */
export const pageVariants = (p: ExercisePageData) => p.variations.flatMap((r) => r.variants);
/** The est. 1RM series and PRs of every variation together (#229). */
export const pageE1rm = (p: ExercisePageData) => p.variations.flatMap((r) => r.e1rm_series);
export const pagePrs = (p: ExercisePageData) => p.variations.flatMap((r) => r.prs);

/** An exercise's name with its first variation's tracking and load, for forms
 * that still take them per exercise (#230, #231). */
export const exFields = (e: Pick<Exercise, "name" | "variations">) => ({ name: e.name, tracking: exTracking(e), load: exLoad(e) });
