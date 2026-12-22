import { screen, within } from "@testing-library/react";
import { renderApp } from "../test/renderApp";
import { testMe } from "../test/fakeAuth";
import { AuthGate } from "./AuthGate";

const fresh = { ...testMe, onboarded: false };

/**
 * Renders AuthGate for a user who hasn't chosen a split, over a fake API.
 * @returns What `renderApp` returns.
 */
function render() {
  return renderApp({
    me: fresh,
    ui: (
      <AuthGate>
        <p>The app</p>
      </AuthGate>
    ),
    routes: { "POST /v1/onboarding": { ...fresh, onboarded: true } },
  });
}

describe("first sign-in", () => {
  it("lists every split with the groups it creates", async () => {
    render();
    const splits = await screen.findByRole("radiogroup", { name: "Split" });
    const radios = within(splits).getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual([
      "Body-part splitLegsChestBackShouldersArms",
      "Push / Pull / LegsPushPullLegs",
      "Upper / LowerUpperLower",
      "Full bodyFull Body AFull Body B",
      "CustomNo groups. Build your own.",
    ]);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByText("The app")).not.toBeInTheDocument();
  });

  it("saves the split and goal, then shows the app", async () => {
    const { user, api } = render();
    await user.click(await screen.findByRole("radio", { name: /Push \/ Pull \/ Legs/ }));
    await user.click(screen.getByRole("button", { name: "More workouts per week" }));
    expect(screen.getByRole("group", { name: "Weekly workout goal" })).toHaveTextContent("4 / week");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(api.called("POST", "/v1/onboarding")[0].body).toEqual({ split: "push_pull_legs", weekly_goal: 4 });
    expect(await screen.findByText("The app")).toBeInTheDocument();
  });

  it("Skip is Custom with the default goal", async () => {
    const { user, api } = render();
    await user.click(await screen.findByRole("button", { name: "Skip" }));
    expect(api.called("POST", "/v1/onboarding")[0].body).toEqual({ split: "custom", weekly_goal: 3 });
  });

  it("keeps the goal between 1 and 7", async () => {
    const { user } = render();
    const less = await screen.findByRole("button", { name: "Fewer workouts per week" });
    for (let i = 0; i < 3; i++) await user.click(less);
    expect(less).toBeDisabled();
    expect(screen.getByRole("group", { name: "Weekly workout goal" })).toHaveTextContent("1 / week");
  });
});
