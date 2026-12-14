import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { exercise, variant } from "@/test/libraryFixtures";
import { SetRows } from "./SetRows";

describe("SetRows to failure", () => {
  it("shows a blank count marked F and toggles it", async () => {
    const onChange = vi.fn();
    const v = variant(exercise({ name: "Curl" }), { reps: null, to_failure: true });
    render(
      <SetRows
        variant={v}
        sets={[]}
        rows={[{ key: "r", status: "pending", segments: [{ weight: "135", amount: "", failure: true }] }]}
        weightStep={500}
        onChange={onChange}
        onDone={vi.fn()}
        onUndo={vi.fn()}
      />,
    );
    expect(screen.getByRole("textbox", { name: "Reps, set 1" })).toHaveAttribute("placeholder", "F");
    const toggle = screen.getByRole("button", { name: "To failure, set 1" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith("r", [{ weight: "135", amount: "", failure: false }]);
  });
});
