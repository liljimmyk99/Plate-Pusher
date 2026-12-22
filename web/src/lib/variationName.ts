import type { Exercise, Variation } from "@/api";
import { LOAD_LABELS } from "./weight";

const EQUIPMENT = ["Dumbbell", "Barbell", "Kettlebell", "Cable", "Machine", "Smith", "Band", "Rope", "Bodyweight"];

/**
 * A name to prefill for the unnamed variation: equipment in the exercise's name, else its load
 * type, else "Original".
 *
 * @param exercise - The exercise, for its name.
 * @param v - The unnamed variation, for its load type.
 * @returns The suggested name.
 */
export function suggestVariationName(exercise: Pick<Exercise, "name">, v: Pick<Variation, "load">): string {
  const word = EQUIPMENT.find((w) => new RegExp(`\\b${w}\\b`, "i").test(exercise.name));
  if (word) return word;
  return v.load === "weighted" ? "Original" : LOAD_LABELS[v.load];
}
