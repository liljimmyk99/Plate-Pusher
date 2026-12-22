import type { Schemas } from "../api";

type ShareFile = Schemas["ShareFile"];

/**
 * Builds a shared variant: 3 × 10 @ 135.
 * @param ref - Its name within the share.
 * @param over - The fields to set.
 * @returns The variant.
 */
const v = (ref: string, over: Partial<Schemas["ShareVariant"]> = {}): Schemas["ShareVariant"] => ({
  ref, style: "straight", sets: 3, reps: 10, steps: [], to_failure: false, target_weight: 13500, target_seconds: null, ...over,
});

/**
 * Builds a version 1 routine share with a straight variant and a drop variant.
 * @param over - The fields to set.
 * @returns The share.
 */
export function routineShare(over: Partial<ShareFile> = {}): ShareFile {
  return {
    format: "plate-pusher-share",
    version: 1,
    kind: "routine",
    shared_at: "2026-12-15T18:00:00Z",
    includes_weights: true,
    exercises: [
      {
        name: "Bench Press", tracking: "weight_reps", load: "weighted", primary_group: "Chest", secondary_groups: [], notes: null,
        variations: [{ name: "Incline bench", notes: null, primary_group: null, secondary_groups: [], variants: [v("v1")] }],
      },
      {
        name: "Cable Fly", tracking: "weight_reps", load: "weighted", primary_group: "Chest", secondary_groups: [], notes: null,
        variations: [
          {
            name: "Standard", notes: null, primary_group: null, secondary_groups: [],
            variants: [
              v("v2", {
                style: "drop", sets: 1, reps: null, target_weight: null,
                steps: [
                  { reps: 10, to_failure: false, target_weight: 4000 },
                  { reps: 8, to_failure: false, target_weight: 3000 },
                ],
              }),
            ],
          },
        ],
      },
    ],
    supersets: [],
    routine: { name: "Push A", notes: null, items: ["v1", "v2"] },
    workout: null,
    ...over,
  };
}

/**
 * Builds a version 1 share of a finished workout with one entry of three sets.
 * @returns The share.
 */
export function workoutShare(): ShareFile {
  const r = routineShare();
  return {
    ...r,
    kind: "workout",
    routine: null,
    workout: {
      routine_name: "Push A",
      date: "2026-12-14",
      notes: null,
      entries: [
        {
          variant: "v1", superset: null, notes: null,
          sets: [10, 10, 9].map((reps) => ({ variant: "v1", round: null, segments: [{ weight: 13500, reps, seconds: null, to_failure: false }] })),
        },
      ],
    },
  };
}

/**
 * Copies a share with every target weight left out.
 * @param s - The share.
 * @returns The copy.
 */
export function withoutWeights(s: ShareFile): ShareFile {
  const c = structuredClone(s);
  c.includes_weights = false;
  for (const e of c.exercises) for (const vn of e.variations) for (const x of vn.variants) {
    x.target_weight = null;
    x.steps.forEach((st) => (st.target_weight = null));
  }
  return c;
}

/**
 * Builds the routine share as a version 2 file: groups on the exercise, tracking, load and notes
 * per variation, the only variation unnamed.
 * @returns The share.
 */
export function routineShareV2(): ShareFile {
  const r = routineShare();
  return {
    ...r,
    version: 2,
    exercises: r.exercises.map(({ name, variations }) => ({
      name,
      muscle_groups: ["Chest"],
      variations: variations.map(({ name: vn, notes, variants }) => ({
        name: vn === "Standard" ? null : vn,
        tracking: "weight_reps",
        load: "weighted",
        notes,
        extra_groups: [],
        variants,
      })),
    })),
  };
}

/**
 * Builds a library share: Bench Press with two variations, Cable Fly with its only, unnamed one.
 * @returns The share.
 */
export function libraryShare(): ShareFile {
  const r = routineShareV2();
  const [bench, fly] = r.exercises;
  return {
    ...r,
    kind: "library",
    routine: null,
    exercises: [
      { ...bench, variations: [{ ...bench.variations[0], name: "Flat" }, { ...bench.variations[0], name: "Incline bench", variants: [v("v3", { reps: 12 })] }] },
      fly,
    ],
  };
}
