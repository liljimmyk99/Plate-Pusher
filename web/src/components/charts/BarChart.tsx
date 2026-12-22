import { cn } from "@/lib/utils";
import { ChartTable } from "./ChartTable";
import { axisFor, axisLabelWidth, scaleLinear, FILL, type ChartColor } from "./scale";
import { useWidth } from "./useWidth";

export interface Bar {
  key: string;
  label: string;
  value: number;
}

/**
 * Bars on the design tokens (#45). Vertical bars over a time axis (workouts per week, with a dashed
 * goal line), where the latest one with a value is in the accent colour and the earlier ones are
 * neutral; or horizontal bars by category (volume by muscle group). Each bar has a tooltip title; a
 * hidden table is the text alternative.
 *
 * @param props - The title, the bars, how to write their values and labels, and the look.
 * @returns The chart, or a "No data yet" box when every value is 0.
 */
export function BarChart({
  title,
  bars,
  formatValue,
  formatLabel = (l) => l,
  reference,
  color = 1,
  horizontal = false,
  height = 180,
  valueHeader = "Value",
  labelHeader = "Week",
  className,
}: {
  title: string;
  bars: Bar[];
  formatValue: (v: number) => string;
  formatLabel?: (l: string) => string;
  reference?: { value: number; label: string };
  color?: ChartColor;
  horizontal?: boolean;
  height?: number;
  valueHeader?: string;
  labelHeader?: string;
  className?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const empty = bars.length === 0 || bars.every((b) => b.value === 0);
  const values = bars.map((b) => b.value);
  if (reference) values.push(reference.value);
  const axis = axisFor(values, { zero: true });
  const table = (
    <ChartTable
      caption={title}
      rowHeader={labelHeader}
      columns={[valueHeader]}
      rows={bars.map((b) => ({ label: formatLabel(b.label), cells: [formatValue(b.value)] }))}
    />
  );
  if (empty) {
    return (
      <figure className={cn("flex min-w-0 flex-col gap-2", className)}>
        <div
          role="img"
          aria-label={`${title}: no data yet`}
          className="flex items-center justify-center rounded-lg border border-dashed border-planned-border text-sm text-muted-foreground"
          style={{ height: horizontal ? 96 : height }}
        >
          No data yet
        </div>
        {table}
      </figure>
    );
  }

  if (horizontal) {
    const row = 28;
    const labelW = Math.min(140, Math.round(width * 0.32));
    const valueW = 72;
    const h = bars.length * row;
    const x = scaleLinear(0, axis.max, 0, Math.max(1, width - labelW - valueW));
    return (
      <figure className={cn("flex min-w-0 flex-col gap-2", className)}>
        <div ref={ref} className="w-full">
          <svg role="img" aria-label={title} width={width} height={h} viewBox={`0 0 ${width} ${h}`} className="block">
            {bars.map((b, i) => (
              <g key={b.key} transform={`translate(0,${i * row})`}>
                <title>{`${formatLabel(b.label)}: ${formatValue(b.value)}`}</title>
                <text x={0} y={row / 2} dy="0.32em" className="fill-foreground text-xs">
                  {formatLabel(b.label)}
                </text>
                <rect x={labelW} y={6} width={Math.max(b.value > 0 ? 2 : 0, x(b.value))} height={row - 12} rx={3}
                  className={FILL[color]} />
                <text x={labelW + x(b.value) + 6} y={row / 2} dy="0.32em" className="fill-muted-foreground text-[11px] tabular-nums">
                  {formatValue(b.value)}
                </text>
              </g>
            ))}
          </svg>
        </div>
        {table}
      </figure>
    );
  }

  const M = { top: 8, right: 8, bottom: 22, left: axisLabelWidth(axis.ticks.map(formatValue)) };
  const n = bars.length;
  const latest = bars.findLastIndex((b) => b.value > 0);
  const slot = (width - M.left - M.right) / n;
  const bw = Math.max(2, Math.min(36, slot * 0.6));
  const y = scaleLinear(axis.min, axis.max, height - M.bottom, M.top);
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((width - M.left) / 56))));
  return (
    <figure className={cn("flex min-w-0 flex-col gap-2", className)}>
      <div ref={ref} className="w-full">
        <svg role="img" aria-label={title} width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block">
          {axis.ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} className="stroke-border" strokeWidth={1} />
              <text x={M.left - 6} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {formatValue(t)}
              </text>
            </g>
          ))}
          {bars.map((b, i) => {
            const cx = M.left + slot * i + slot / 2;
            return (
              <g key={b.key} data-latest={i === latest ? "true" : undefined}>
                <title>{`${formatLabel(b.label)}: ${formatValue(b.value)}`}</title>
                <rect x={cx - bw / 2} y={y(b.value)} width={bw} height={Math.max(0, y(0) - y(b.value))} rx={3}
                  className={i === latest ? FILL[color] : "fill-chart-5 opacity-60"} />
                {i % labelEvery === 0 && (
                  <text x={cx} y={height - 6} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                    {formatLabel(b.label)}
                  </text>
                )}
              </g>
            );
          })}
          {reference && (
            <line x1={M.left} x2={width - M.right} y1={y(reference.value)} y2={y(reference.value)}
              className="stroke-muted-foreground" strokeDasharray="5 4" strokeWidth={1.5} data-testid="reference-line" />
          )}
        </svg>
      </div>
      {reference && (
        <figcaption className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span aria-hidden className="h-0 w-4 border-t border-dashed border-muted-foreground" />
          {reference.label}
        </figcaption>
      )}
      {table}
    </figure>
  );
}
