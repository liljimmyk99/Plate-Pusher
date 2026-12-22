import { fireEvent, render, screen, within } from "@testing-library/react";
import { formatPounds } from "@/lib/weight";
import { BarChart, LineChart, Sparkline, axisFor, niceStep } from ".";

describe("axis maths", () => {
  test("nice integer steps", () => {
    expect(niceStep(10000, 4)).toBe(5000);
    expect(niceStep(7, 4)).toBe(2);
    expect(niceStep(0.5, 4)).toBe(1);
    expect(niceStep(0, 4)).toBe(1);
  });

  test("covers every value with whole steps", () => {
    const a = axisFor([9500, 10500, 13500]);
    expect(a.min).toBeLessThanOrEqual(9500);
    expect(a.max).toBeGreaterThanOrEqual(13500);
    expect(a.ticks.every(Number.isInteger)).toBe(true);
    expect(a.ticks[0]).toBe(a.min);
    expect(a.ticks.at(-1)).toBe(a.max);
  });

  test("zero and flat ranges", () => {
    expect(axisFor([50, 80], { zero: true }).min).toBe(0);
    const flat = axisFor([13500, 13500]);
    expect(flat.max).toBeGreaterThan(flat.min);
    expect(axisFor([]).ticks.length).toBeGreaterThan(1);
  });
});

describe("LineChart", () => {
  const labels = ["2026-11-02", "2026-11-09", "2026-11-16"];
  const series = [
    { key: "ww", label: "Working weight", color: 1 as const, values: [13500, null, 14000] },
    { key: "t", label: "Target", color: 2 as const, values: [13500, 13500, 14000], step: true },
  ];

  test("is an image with a data table as its text alternative", () => {
    render(<LineChart title="Bench progression" labels={labels} series={series} formatValue={formatPounds} />);
    expect(screen.getByRole("img", { name: "Bench progression" })).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Bench progression" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Date", "Working weight", "Target"]);
    expect(within(rows[2]).getAllByRole("cell").map((c) => c.textContent)).toEqual(["—", "135"]);
    expect(within(rows[3]).getByRole("rowheader")).toHaveTextContent("2026-11-16");
  });

  test("hides the table, caption included, inside a visually hidden wrapper", () => {
    // Firefox draws a caption outside its table's box, so sr-only must wrap the table.
    render(<LineChart title="Bench progression" labels={labels} series={series} formatValue={formatPounds} />);
    const table = screen.getByRole("table", { name: "Bench progression" });
    expect(table.parentElement).toHaveClass("sr-only");
  });

  test("draws a gap for null, dots for points and a step path for targets", () => {
    const { container } = render(<LineChart title="P" labels={labels} series={series} formatValue={formatPounds} />);
    const ww = container.querySelector('[data-series="ww"] path')!.getAttribute("d")!;
    expect(ww.match(/M/g)).toHaveLength(2); // the null splits the line
    expect(container.querySelectorAll('[data-series="ww"] circle')).toHaveLength(2);
    const target = container.querySelector('[data-series="t"] path')!.getAttribute("d")!;
    expect(target).toMatch(/H.*V/);
    expect(container.querySelectorAll('[data-series="t"] circle')).toHaveLength(0);
  });

  test("shows the values under the pointer", () => {
    render(<LineChart title="P" labels={labels} series={series} formatValue={formatPounds} formatLabel={(l) => l.slice(5)} />);
    const svg = screen.getByRole("img", { name: "P" });
    fireEvent.pointerMove(svg, { clientX: 590, clientY: 50 });
    const tip = screen.getByTestId("chart-tooltip");
    expect(tip).toHaveTextContent("11-16");
    expect(tip).toHaveTextContent("Working weight: 140");
    expect(tip).toHaveTextContent("Target: 140");
    fireEvent.pointerLeave(svg);
    expect(screen.queryByTestId("chart-tooltip")).not.toBeInTheDocument();
  });

  test("a reference line, a note and the legend", () => {
    render(<LineChart title="P" labels={labels} series={series} formatValue={formatPounds} reference={{ value: 13000, label: "Goal" }} note="Lower is better" />);
    expect(screen.getByTestId("reference-line")).toBeInTheDocument();
    expect(screen.getByText("Lower is better")).toBeInTheDocument();
    expect(screen.getByText("Goal")).toBeInTheDocument();
    expect(screen.getByRole("figure")).toHaveTextContent("Working weight");
  });

  test("an unfinished last point is dashed and named in the legend, and left out when there is none", () => {
    /**
     * Builds a three-week line chart whose last week is unfinished.
     * @param values - The value of each week, null for none.
     * @returns The chart.
     */
    const line = (values: (number | null)[]) => (
      <LineChart title="Volume" labels={["a", "b", "c"]} series={[{ key: "v", label: "Volume", color: 1, values }]} formatValue={String} partialLast="This week so far" />
    );
    const { container, rerender } = render(line([3, 4, 1]));
    expect(screen.getByTestId("partial-segment")).toBeInTheDocument();
    expect(container.querySelector("[data-series] path")!.getAttribute("d")!.match(/[ML]/g)).toHaveLength(2);
    expect(screen.getByText("This week so far")).toBeInTheDocument();
    rerender(line([3, 4, null]));
    expect(screen.queryByTestId("partial-segment")).not.toBeInTheDocument();
    expect(screen.queryByText("This week so far")).not.toBeInTheDocument();
  });

  test("empty data says so", () => {
    render(<LineChart title="Volume" labels={[]} series={[]} formatValue={String} />);
    expect(screen.getByRole("img", { name: "Volume: no data yet" })).toHaveTextContent("No data yet");
  });
});

describe("BarChart", () => {
  const bars = [
    { key: "a", label: "Nov 9", value: 3 },
    { key: "b", label: "Nov 16", value: 2 },
    { key: "c", label: "Nov 23", value: 0 },
  ];

  test("vertical bars with a goal line, the latest one with a value highlighted, and a table", () => {
    const { container } = render(
      <BarChart title="Workouts per week" bars={bars} formatValue={String} reference={{ value: 3, label: "Goal 3" }} valueHeader="Workouts" />,
    );
    expect(screen.getByRole("img", { name: "Workouts per week" })).toBeInTheDocument();
    expect(screen.getByTestId("reference-line")).toBeInTheDocument();
    expect(screen.getByText("Goal 3")).toBeInTheDocument();
    expect(container.querySelectorAll("rect")).toHaveLength(3);
    expect(container.querySelector('[data-latest="true"] title')).toHaveTextContent("Nov 16: 2");
    expect(container.querySelectorAll("rect.fill-chart-1")).toHaveLength(1);
    const rows = within(screen.getByRole("table", { name: "Workouts per week" })).getAllByRole("row");
    expect(within(rows[3]).getByRole("cell")).toHaveTextContent("0");
    expect(container.querySelector("title")).toHaveTextContent("Nov 9: 3");
  });

  test("horizontal bars by category", () => {
    render(
      <BarChart horizontal title="Volume by muscle group" labelHeader="Muscle group" bars={[{ key: "1", label: "Chest", value: 250000 }]} formatValue={(v) => formatPounds(v)} />,
    );
    expect(screen.getByRole("img", { name: "Volume by muscle group" })).toHaveTextContent("Chest");
    expect(screen.getByRole("table", { name: "Volume by muscle group" })).toHaveTextContent("2500");
  });

  test("all zero is empty", () => {
    render(<BarChart title="W" bars={[{ key: "a", label: "x", value: 0 }]} formatValue={String} />);
    expect(screen.getByRole("img", { name: "W: no data yet" })).toBeInTheDocument();
  });
});

describe("Sparkline", () => {
  test("labels the trend", () => {
    render(<Sparkline values={[9500, 10000, 10500]} label="Working weight" formatValue={formatPounds} />);
    expect(screen.getByRole("img", { name: "Working weight: 95 to 105 over the last 3 workouts" })).toBeInTheDocument();
  });

  test("one point and none", () => {
    const { container, rerender } = render(<Sparkline values={[6000]} label="Duration" formatValue={(s) => `${s}s`} />);
    expect(screen.getByRole("img", { name: "Duration: 6000s, one workout" })).toBeInTheDocument();
    expect(container.querySelector("polyline")).toBeNull();
    rerender(<Sparkline values={[]} label="Duration" formatValue={String} />);
    expect(container.querySelector("svg")).toBeNull();
  });
});
