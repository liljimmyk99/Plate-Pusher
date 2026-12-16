import { screen, within } from "@testing-library/react";
import { localToday } from "@/lib/dates";
import { frequency, thisMonday, weekly } from "../../test/analyticsFixtures";
import { renderApp } from "../../test/renderApp";

// The same fixture drives the Analytics screen's tiles: the numbers must match.
const week = weekly([{ volume: 2_162_500, reps: 246, workouts: 3 }]);
const freq = frequency({ workouts: [3], goal_streak: 3 });

describe("Today · This week", () => {
  it("shows goal progress with the weekly goal streak, volume and reps, and PRs on the last workout", async () => {
    const { api } = renderApp({
      path: "/",
      routes: {
        "GET /v1/routines": { items: [] },
        "GET /v1/routine-groups": { items: [] },
        "GET /v1/settings": { weekly_goal: 3 },
        "GET /v1/workouts/current": { workout: null },
        "GET /v1/workouts": {
          items: [
            {
              id: "w9", routine_id: "r", routine_name: "Push A", date: localToday(), started_at: `${localToday()}T10:00:00.000Z`,
              finished_at: `${localToday()}T11:00:00.000Z`, entry_count: 3, set_count: 9, week_start: thisMonday(), pr_count: 2,
            },
          ],
          weeks: [],
          next_cursor: null,
        },
        "GET /v1/analytics/frequency": freq,
        "GET /v1/analytics/weekly": week,
      },
    });
    expect(await screen.findByText("1 of 3 · 3-week streak")).toBeInTheDocument();
    const numbers = screen.getByLabelText("This week's numbers");
    await within(numbers).findByText("21,625 lb");
    expect(numbers).toHaveTextContent("Volume21,625 lb");
    expect(numbers).toHaveTextContent("Reps246");
    expect(api.called("GET", "/v1/analytics/weekly")[0].query.get("from")).toBe(thisMonday());
    expect(await screen.findByRole("link", { name: /^Last workout: Push A · .* · 9 sets · 2 PRs$/ })).toBeInTheDocument();
  });
});
