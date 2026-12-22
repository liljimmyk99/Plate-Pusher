import { cn } from "@/lib/utils";
import { axisFor, scaleLinear, FILL, STROKE, type ChartColor } from "./scale";

/**
 * A tiny trend line for variant cards (#45): no axes, the last point marked. Its label says where
 * the trend went, so it reads without the drawing.
 *
 * @param props - The values, what they are, how to write them, and the size.
 * @returns The drawing, or nothing without values.
 */
export function Sparkline({
  values,
  label,
  formatValue,
  color = 1,
  width = 96,
  height = 28,
  className,
}: {
  values: number[];
  /** What is plotted, e.g. "Working weight". */
  label: string;
  formatValue: (v: number) => string;
  color?: ChartColor;
  width?: number;
  height?: number;
  className?: string;
}) {
  if (values.length === 0) return null;
  const n = values.length;
  const axis = axisFor(values, { count: 2 });
  const pad = 3;
  const x = n === 1 ? () => width / 2 : scaleLinear(0, n - 1, pad, width - pad);
  const y = scaleLinear(axis.min, axis.max, height - pad, pad);
  const points = values.map((v, i) => `${x(i)},${y(v)}`).join(" ");
  const first = values[0];
  const last = values[n - 1];
  const summary =
    n === 1
      ? `${label}: ${formatValue(last)}, one workout`
      : `${label}: ${formatValue(first)} to ${formatValue(last)} over the last ${n} workouts`;
  return (
    <svg role="img" aria-label={summary} width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={cn("shrink-0", className)}>
      <title>{summary}</title>
      {n > 1 && <polyline points={points} fill="none" className={STROKE[color]} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />}
      <circle cx={x(n - 1)} cy={y(last)} r={2.5} className={FILL[color]} />
    </svg>
  );
}
