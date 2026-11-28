import { screen, within } from "@testing-library/react";
import { renderApp } from "../../test/renderApp";
import { routine, routineGroup } from "../../test/libraryFixtures";

function render(routines: ReturnType<typeof routine>[]) {
  return renderApp({
    path: "/",
    routes: {
      "GET /v1/routines": { items: routines },
      "GET /v1/routine-groups": { items: [routineGroup("rg1", "Legs")] },
      "GET /v1/settings": { weekly_goal: 3 },
    },
  });
}

describe("Today", () => {
  it("keeps the user's order and marks the one Suggested routine", async () => {
    render([
      routine({ id: "a", name: "Legs A", group_id: "rg1" }),
      routine({ id: "b", name: "Legs B", group_id: "rg1", suggested: true }),
      routine({ id: "c", name: "Loose" }),
    ]);
    const list = await screen.findByRole("list", { name: "Routines" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => li.getAttribute("aria-label"))).toEqual(["Legs A", "Legs B (suggested)", "Loose"]);
    expect(within(items[1]).getByText("Suggested")).toBeInTheDocument();
    expect(within(items[0]).queryByText("Suggested")).not.toBeInTheDocument();
    expect(within(items[0]).getByText("Legs · 1 item · never done")).toBeInTheDocument();
    // Starting a workout arrives with logging (M2).
    expect(within(items[1]).getByRole("button", { name: "Start Legs B" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start Empty Workout" })).toBeDisabled();
  });

  it("invites a first routine and shows the goal", async () => {
    render([]);
    expect(await screen.findByRole("link", { name: "New routine" })).toHaveAttribute("href", "/routines/new");
    expect(screen.getByText(/Your goal is 3 workouts a week/)).toBeInTheDocument();
  });
});
