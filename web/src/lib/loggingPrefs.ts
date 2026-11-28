/**
 * Logging preferences, per device under the one `prefs` key: the weight
 * step for − / + (hundredths of a pound; 1, 2.5, 5 or 10 lb, default 5)
 * and keep the screen awake during a workout (default on).
 */
import { readPrefs, writePrefs } from "./prefs";

export const WEIGHT_STEPS = [100, 250, 500, 1000] as const;
export type WeightStep = (typeof WEIGHT_STEPS)[number];
export const DEFAULT_WEIGHT_STEP: WeightStep = 500;

export function savedWeightStep(storage?: Storage): WeightStep {
  const v = readPrefs(storage).weightStep;
  return WEIGHT_STEPS.includes(v as WeightStep) ? (v as WeightStep) : DEFAULT_WEIGHT_STEP;
}

export function saveWeightStep(step: WeightStep, storage?: Storage): void {
  writePrefs({ weightStep: step }, storage);
}

export function savedKeepAwake(storage?: Storage): boolean {
  const v = readPrefs(storage).keepAwake;
  return typeof v === "boolean" ? v : true;
}

export function saveKeepAwake(on: boolean, storage?: Storage): void {
  writePrefs({ keepAwake: on }, storage);
}
