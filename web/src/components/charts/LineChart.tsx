import { useState, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import { ChartTable } from "./ChartTable";
import { axisFor, axisLabelWidth, scaleLinear, STROKE, FILL, SWATCH, type ChartColor } from "./scale";
import { useWidth } from "./useWidth";

/** One line. `values` line up with the chart's `labels`; null is a gap. */
export interface LineSeries {
  key: string;
  label: string;
  color: ChartColor;
  values: (number | null)[];
  /** Draw as a step line (a value holds until the next one): targets. */
  step?: boolean;
  dashed?: boolean;
  /** Join points across gaps instead of breaking the line (comparing series with different dates). */
  connect?: boolean;
}

const PAD = { top: 10, right: 12, bottom: 24 };

/**
 * A line chart on the design tokens (#45): several series over the same x labels (workouts or
 * weeks, evenly spaced), optional step lines for targets and a dashed reference line. Hovering or
 * tapping shows the values at that point; a hidden table is its text alternative.
 *
 * @param props - The title, the labels, the lines, how to write their values, and the look.
 * @returns The chart, or a "No data yet" box when no line has a value.
 */
export function LineChart({
  title,
  labels,
  series,
  formatValue,
  formatLabel = (l) => l,
  reference,
  note,
  height = 220,
  zero = false,
  partialLast,
  className,
}: {
  /** Names the chart for assistive tech and captions its table. */
  title: string;
  labels: string[];
  series: LineSeries[];
  formatValue: (v: number) => string;
  formatLabel?: (l: string) => string;
  /** A dashed horizontal line, e.g. a goal. */
  reference?: { value: number; label: string };
  /** Shown under the legend, e.g. "Lower is better". */
  note?: string;
  height?: number;
  /** Start the y axis at zero. */
  zero?: boolean;
  /** The last label is still in progress: its point is hollow, reached by a dashed line, and this text says so in the legend. */
  partialLast?: string;
  className?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  if (reference) all.push(reference.value);
  const empty = labels.length === 0 || series.every((s) => s.values.every((v) => v === null));
  const axis = axisFor(all, { zero });
  const M = { ...PAD, left: axisLabelWidth(axis.ticks.map(formatValue)) };
  const n = labels.length;
  const x = n <= 1 ? () => (M.left + width - M.right) / 2 : scaleLinear(0, n - 1, M.left, width - M.right);
  const y = scaleLinear(axis.min, axis.max, height - M.bottom, M.top);

  /**
   * Whether a line's last point is still in progress.
   *
   * @param s - The line.
   * @returns True when it has a last value and the chart was told that point is partial.
   */
  const partial = (s: LineSeries) => partialLast !== undefined && s.values[n - 1] != null;
  /**
   * A line's SVG path, without a partial last point (drawn dashed on its own). Gaps break it,
   * unless it is a step line or joins across them.
   *
   * @param s - The line.
   * @returns The path's `d`, empty when it has no points.
   */
  const pathFor = (s: LineSeries) => {
    let d = "";
    let open = false;
    s.values.forEach((v, i) => {
      if (v === null || (i === n - 1 && partial(s))) {
        open = s.step || s.connect ? open : false;
        return;
      }
      if (!open) {
        d += `M${x(i)},${y(v)}`;
        open = true;
      } else if (s.step) {
        d += `H${x(i)}V${y(v)}`;
      } else {
        d += `L${x(i)},${y(v)}`;
      }
    });
    // A step line holds its last value to the right edge.
    if (s.step && open && n > 1) d += `H${width - M.right}`;
    return d;
  };

  /**
   * Makes the point nearest the pointer the active one.
   *
   * @param e - The pointer event on the drawing.
   */
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    if (n === 0) return;
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / (box.width || width)) * width;
    const i = n <= 1 ? 0 : Math.round(((px - M.left) / (width - M.left - M.right)) * (n - 1));
    setActive(Math.max(0, Math.min(n - 1, i)));
  };

  const xTickIdx = n <= 1 ? [0] : n <= 4 ? labels.map((_, i) => i) : [0, Math.round((n - 1) / 2), n - 1];
  const tip = active === null ? null : series.filter((s) => s.values[active] != null);

  return (
    <figure className={cn("flex min-w-0 flex-col gap-2", className)}>
      <div ref={ref} className="relative w-full">
        {empty ? (
          <div
            role="img"
            aria-label={`${title}: no data yet`}
            className="flex items-center justify-center rounded-lg border border-dashed border-planned-border text-sm text-muted-foreground"
            style={{ height }}
          >
            No data yet
          </div>
        ) : (
          <svg
            role="img"
            aria-label={title}
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            className="block touch-pan-y select-none"
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setActive(null)}
          >
            {axis.ticks.map((t) => (
              <g key={t}>
                <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} className="stroke-border" strokeWidth={1} />
                <text x={M.left - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                  {formatValue(t)}
                </text>
              </g>
            ))}
            {xTickIdx.map((i) => (
              <text
                key={i}
                x={x(i)}
                y={height - 6}
                textAnchor={n > 1 && i === 0 ? "start" : n > 1 && i === n - 1 ? "end" : "middle"}
                className="fill-muted-foreground text-[11px]"
              >
                {formatLabel(labels[i])}
              </text>
            ))}
            {reference && (
              <line
                x1={M.left}
                x2={width - M.right}
                y1={y(reference.value)}
                y2={y(reference.value)}
                className="stroke-muted-foreground"
                strokeDasharray="5 4"
                strokeWidth={1.5}
                data-testid="reference-line"
              />
            )}
            {series.map((s) => (
              <g key={s.key} data-series={s.key}>
                <path
                  d={pathFor(s)}
                  fill="none"
                  className={STROKE[s.color]}
                  strokeWidth={s.step ? 1.5 : 2}
                  strokeDasharray={s.dashed || s.step ? "4 3" : undefined}
                  strokeLinejoin="round"
                />
                {partial(s) && n > 1 && s.values[n - 2] != null && (
                  <path
                    d={`M${x(n - 2)},${y(s.values[n - 2] as number)}L${x(n - 1)},${y(s.values[n - 1] as number)}`}
                    className={cn(STROKE[s.color], "opacity-60")}
                    strokeWidth={2}
                    strokeDasharray="4 4"
                    data-testid="partial-segment"
                  />
                )}
                {!s.step &&
                  s.values.map((v, i) =>
                    v === null ? null : (
                      <circle
                        key={i}
                        cx={x(i)}
                        cy={y(v)}
                        r={active === i ? 4.5 : 3}
                        className={i === n - 1 && partial(s) ? cn("fill-card", STROKE[s.color]) : FILL[s.color]}
                        strokeWidth={i === n - 1 && partial(s) ? 1.5 : undefined}
                      />
                    ),
                  )}
              </g>
            ))}
            {active !== null && tip && tip.length > 0 && (
              <g pointerEvents="none" data-testid="chart-tooltip">
                <line x1={x(active)} x2={x(active)} y1={M.top} y2={height - M.bottom} className="stroke-muted-foreground" strokeWidth={1} />
                <Tip
                  left={M.left}
                  top={M.top}
                  x={x(active)}
                  width={width}
                  lines={[formatLabel(labels[active]), ...tip.map((s) => `${s.label}: ${formatValue(s.values[active] as number)}`)]}
                />
              </g>
            )}
          </svg>
        )}
      </div>
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span aria-hidden className={cn("h-0.5 w-4 rounded-full", SWATCH[s.color], (s.step || s.dashed) && "opacity-70")} />
            {s.label}
          </span>
        ))}
        {reference && (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-0 w-4 border-t border-dashed border-muted-foreground" />
            {reference.label}
          </span>
        )}
        {series.some(partial) && <span>{partialLast}</span>}
        {note && <span className="font-medium text-foreground">{note}</span>}
      </figcaption>
      <ChartTable
        caption={title}
        rowHeader="Date"
        columns={series.map((s) => s.label)}
        rows={labels.map((l, i) => ({
          label: formatLabel(l),
          cells: series.map((s) => (s.values[i] == null ? "—" : formatValue(s.values[i] as number))),
        }))}
      />
    </figure>
  );
}

/**
 * A small value box near x, kept inside the chart.
 *
 * @param props - The point's x, the chart's bounds, and the lines of text.
 * @returns The box.
 */
function Tip({ x, width, lines, left: minLeft, top }: { x: number; width: number; lines: string[]; left: number; top: number }) {
  const w = Math.max(...lines.map((l) => l.length)) * 6.6 + 16;
  const h = lines.length * 16 + 8;
  const left = Math.min(Math.max(minLeft, x + 8 + w > width ? x - 8 - w : x + 8), width - w);
  return (
    <g transform={`translate(${left},${top})`}>
      <rect width={w} height={h} rx={6} className="fill-popover stroke-border" />
      {lines.map((l, i) => (
        <text key={i} x={8} y={18 + i * 16} className={cn("text-[11px] tabular-nums", i === 0 ? "fill-muted-foreground" : "fill-popover-foreground")}>
          {l}
        </text>
      ))}
    </g>
  );
}
