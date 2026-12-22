import { screen, waitFor } from "@testing-library/react";
import { Toaster } from "@/components/ui/sonner";
import { routineShare } from "@/test/shareFixtures";
import { renderApp } from "@/test/renderApp";
import type { FakeRequest } from "@/test/fakeApi";
import { decodeShareLine } from "@/lib/share";
import { COPIED, ShareDialog } from "./ShareDialog";

/**
 * Renders the open share dialog for a routine, with a fake clipboard.
 * @returns What `renderApp` returns, plus `writeText`, the clipboard spy.
 */
function setup() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const ui = renderApp({
    routes: { "GET /v1/routines/:id/share": ({ query }: FakeRequest) => (query.get("weights") === "false" ? { ...routineShare(), includes_weights: false } : routineShare()) },
    ui: (
      <>
        <ShareDialog kind="routine" id="r1" open onOpenChange={() => {}} />
        <Toaster />
      </>
    ),
  });
  // After renderApp: userEvent.setup() installs its own clipboard.
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  return { ...ui, writeText };
}

describe("ShareDialog", () => {
  it("previews the text and copies it with the share line", async () => {
    const { user, writeText } = setup();
    expect(await screen.findByText("Push A · 2 items · 2 exercises")).toBeInTheDocument();
    expect(screen.getByLabelText("Text to copy")).toHaveTextContent("1. Bench Press · Incline bench: 3 × 10 @ 135");
    await user.click(await screen.findByRole("button", { name: /Copy text/ }));
    const copied = writeText.mock.calls[0][0] as string;
    const line = copied.split("\n").at(-1)!;
    expect((await decodeShareLine(line)).routine?.name).toBe("Push A");
    expect(await screen.findByText(COPIED)).toBeInTheDocument();
  });

  it("asks for the share without weights when they are left out", async () => {
    const { user, api } = setup();
    await screen.findByText("Push A · 2 items · 2 exercises");
    await user.click(screen.getByRole("switch", { name: "Leave out weights" }));
    await waitFor(() => expect(api.called("GET", "/v1/routines/r1/share").at(-1)?.query.get("weights")).toBe("false"));
  });

  it("downloads a named file in File mode", async () => {
    const { user } = setup();
    await screen.findByText("Push A · 2 items · 2 exercises");
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    await user.click(screen.getByRole("radio", { name: "File" }));
    expect(screen.getByText(/plate-pusher-routine-push-a\.json/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Download file/ }));
    expect(URL.createObjectURL).toHaveBeenCalled();
  });
});
