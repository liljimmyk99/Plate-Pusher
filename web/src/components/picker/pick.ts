import type { Variant, VariantScheme } from "@/api";

/**
 * What the picker hands back. For a routine or a workout it is always an isolated variant
 * (existing, or created by the picker). For a superset member it is a scheme
 * for a variation, which the superset creates inside itself, since superset
 * variants are separate from isolated ones.
 */
export type PickResult =
  | { kind: "variant"; variant: Variant }
  | { kind: "scheme"; scheme: VariantScheme; displayName: string; label: string };

/** Where the picked exercise goes: a routine or the workout in progress (isolated variants), or a superset member. */
export type PickTarget = "routine" | "workout" | "superset";
