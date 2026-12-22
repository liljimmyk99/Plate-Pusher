/**
 * Axis maths for the hand-built charts (web/AGENTS.md "Charts"). Values are
 * the API's integers (hundredths of a pound, seconds, reps, volume); ticks
 * stay integers so labels go through the same formatters as everything else.
 */

/**
 * A "nice" step (1, 2 or 5 × 10ⁿ, at least 1) that splits range into about count parts.
 *
 * @param range - The distance to split.
 * @param count - About how many parts.
 * @returns The step, 1 when there is nothing to split.
 */
export function niceStep(range: number, count: number): number {
  if (!(range > 0) || count < 1) return 1;
  const raw = range / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  return Math.max(1, Math.round(step));
}

export interface Axis {
  min: number;
  max: number;
  ticks: number[];
}

/**
 * A y axis covering every value (and 0 when zero is true): rounded out to whole steps, with about
 * count ticks. An empty or flat range still gets some height.
 *
 * @param values - The values to cover.
 * @param options - About how many ticks to aim for, and whether to include 0.
 * @returns The axis's ends and its ticks.
 */
export function axisFor(values: number[], { count = 4, zero = false }: { count?: number; zero?: boolean } = {}): Axis {
  const finite = values.filter((v) => Number.isFinite(v));
  let lo = finite.length ? Math.min(...finite) : 0;
  let hi = finite.length ? Math.max(...finite) : 1;
  if (zero) lo = Math.min(lo, 0);
  if (lo === hi) {
    const pad = Math.max(1, Math.abs(hi) * 0.1);
    hi += pad;
    lo = zero && lo >= 0 ? lo : lo - pad;
    if (lo < 0 && finite.every((v) => v >= 0)) lo = 0;
  }
  const step = niceStep(hi - lo, count);
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = min; t <= max; t += step) ticks.push(t);
  return { min, max, ticks };
}

/**
 * Maps a value in [d0, d1] to [r0, r1]; the middle of the range when the domain is flat.
 *
 * @param d0 - The start of the domain.
 * @param d1 - The end of the domain.
 * @param r0 - Where `d0` lands.
 * @param r1 - Where `d1` lands.
 * @returns The mapping.
 */
export function scaleLinear(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  if (d1 === d0) return () => (r0 + r1) / 2;
  return (v) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);
}

/**
 * Room for the y axis labels: about 6.5px per character at 11px, plus a gap.
 *
 * @param labels - The tick labels.
 * @returns The width in pixels, at least 28.
 */
export function axisLabelWidth(labels: string[]): number {
  return Math.max(28, Math.ceil(Math.max(0, ...labels.map((l) => l.length)) * 6.5) + 12);
}

/** Literal class names per chart colour, so Tailwind sees them. */
export type ChartColor = 1 | 2 | 3 | 4 | 5;
export const STROKE: Record<ChartColor, string> = {
  1: "stroke-chart-1",
  2: "stroke-chart-2",
  3: "stroke-chart-3",
  4: "stroke-chart-4",
  5: "stroke-chart-5",
};
export const FILL: Record<ChartColor, string> = {
  1: "fill-chart-1",
  2: "fill-chart-2",
  3: "fill-chart-3",
  4: "fill-chart-4",
  5: "fill-chart-5",
};
export const SWATCH: Record<ChartColor, string> = {
  1: "bg-chart-1",
  2: "bg-chart-2",
  3: "bg-chart-3",
  4: "bg-chart-4",
  5: "bg-chart-5",
};
