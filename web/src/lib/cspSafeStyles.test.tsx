/**
 * #168 · The shadcn/ui dependencies never add a <style> element, which the CSP
 * blocks; the CSS they need is adopted as constructed stylesheets instead
 * (plugins/cspSafeStyles.ts, src/lib/cspAdoptedStyles.ts, src/lib/cspStyleSingleton.ts).
 */
import { act, render, screen } from "@testing-library/react";
import { Command } from "cmdk";
import {
  AlertDialog,
  Avatar,
  Checkbox,
  Dialog,
  DropdownMenu,
  Label,
  Popover,
  Progress,
  ScrollArea,
  Select,
  Separator,
  Tabs,
  Toggle,
  ToggleGroup,
  Tooltip,
} from "radix-ui";
import type { ReactElement } from "react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

/** jsdom has no constructed stylesheets; this records what would be adopted. */
class FakeSheet {
  css = "";
  /**
   * Replaces the sheet's text, as a constructed stylesheet would.
   * @param css - The new text.
   */
  replaceSync(css: string) {
    this.css = css;
  }
}

/**
 * Reads the styles adopted by the document.
 * @returns The text of every adopted sheet, joined by line breaks.
 */
const adoptedCss = () =>
  (document as unknown as { adoptedStyleSheets: FakeSheet[] }).adoptedStyleSheets.map((s) => s.css).join("\n");

/** Every <style> element added to the document, even one removed again before the test looks. */
let added: string[] = [];

/**
 * Notes every added `<style>` element in `added`.
 * @param records - The mutations to look through.
 */
function record(records: MutationRecord[]) {
  for (const r of records)
    for (const node of r.addedNodes)
      if (node instanceof Element && (node.tagName === "STYLE" || node.querySelector("style"))) added.push(node.outerHTML);
}
const observer = new MutationObserver(record);

beforeAll(() => {
  vi.stubGlobal("CSSStyleSheet", FakeSheet);
  Object.defineProperty(document, "adoptedStyleSheets", { value: [], writable: true, configurable: true });
});

afterAll(() => {
  vi.unstubAllGlobals();
  delete (document as unknown as { adoptedStyleSheets?: unknown }).adoptedStyleSheets;
});

beforeEach(() => {
  added = [];
  observer.observe(document, { childList: true, subtree: true });
});

afterEach(() => observer.disconnect());

/** Checks that no `<style>` element is in the document or was ever added to it. */
function expectNoStyleElements() {
  record(observer.takeRecords());
  expect(added, "<style> elements added").toEqual([]);
  expect(document.querySelectorAll("style")).toHaveLength(0);
}

const overlays: [string, () => ReactElement, string][] = [
  [
    "Dialog",
    () => (
      <Dialog.Root open>
        <Dialog.Portal>
          <Dialog.Overlay />
          <Dialog.Content aria-describedby={undefined}>
            <Dialog.Title>Edit expense</Dialog.Title>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    ),
    "overflow: hidden", // the scroll lock
  ],
  [
    "AlertDialog",
    () => (
      <AlertDialog.Root open>
        <AlertDialog.Portal>
          <AlertDialog.Overlay />
          <AlertDialog.Content aria-describedby={undefined}>
            <AlertDialog.Title>Delete this expense?</AlertDialog.Title>
            <AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    ),
    "overflow: hidden",
  ],
  [
    "DropdownMenu",
    () => (
      <DropdownMenu.Root open>
        <DropdownMenu.Trigger>Account</DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content>
            <DropdownMenu.Item>Sign out</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    ),
    "overflow: hidden",
  ],
  [
    "Select",
    () => (
      <Select.Root open defaultValue="food">
        <Select.Trigger aria-label="Category">
          <Select.Value />
        </Select.Trigger>
        <Select.Portal>
          <Select.Content position="popper">
            <Select.Viewport>
              <Select.Item value="food">
                <Select.ItemText>Food</Select.ItemText>
              </Select.Item>
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    ),
    "[data-radix-select-viewport]",
  ],
  [
    "ScrollArea",
    () => (
      <ScrollArea.Root>
        <ScrollArea.Viewport>Rows</ScrollArea.Viewport>
        <ScrollArea.Scrollbar orientation="vertical">
          <ScrollArea.Thumb />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>
    ),
    "[data-radix-scroll-area-viewport]",
  ],
  [
    "Popover with a cmdk combobox",
    () => (
      <Popover.Root open>
        <Popover.Trigger>Merchant</Popover.Trigger>
        <Popover.Portal>
          <Popover.Content>
            <Command label="Merchants">
              <Command.Input />
              <Command.List>
                <Command.Item>Corner Shop</Command.Item>
              </Command.List>
            </Command>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    ),
    "",
  ],
  [
    "cmdk Command.Dialog",
    () => (
      <Command.Dialog open label="Search">
        <Command.Input />
        <Command.List>
          <Command.Item>Corner Shop</Command.Item>
        </Command.List>
      </Command.Dialog>
    ),
    "overflow: hidden",
  ],
  [
    // Not an overlay, but a new Radix primitive (#169): its hidden form input is styled with React's style prop.
    "Checkbox, Label and Separator in a form",
    () => (
      <form>
        <Checkbox.Root id="confirm" name="confirm" defaultChecked>
          <Checkbox.Indicator />
        </Checkbox.Root>
        <Label.Root htmlFor="confirm">Confirmed</Label.Root>
        <Separator.Root />
      </form>
    ),
    "",
  ],
  [
    // New Radix primitives (#170); Progress moves its fill with React's style prop.
    "Tabs, Toggle, ToggleGroup and Progress",
    () => (
      <>
        <Tabs.Root defaultValue="custom">
          <Tabs.List aria-label="Trend views">
            <Tabs.Trigger value="custom">Custom trends</Tabs.Trigger>
            <Tabs.Trigger value="category">By category</Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="custom">Chart</Tabs.Content>
        </Tabs.Root>
        <Toggle.Root aria-label="Food">Food</Toggle.Root>
        <ToggleGroup.Root type="single" defaultValue="bars" aria-label="Chart">
          <ToggleGroup.Item value="bars">Bars</ToggleGroup.Item>
          <ToggleGroup.Item value="donut">Donut</ToggleGroup.Item>
        </ToggleGroup.Root>
        <Progress.Root value={40} aria-label="Import progress">
          <Progress.Indicator style={{ transform: "translateX(-60%)" }} />
        </Progress.Root>
      </>
    ),
    "",
  ],
  [
    "Tooltip",
    () => (
      <Tooltip.Provider>
        <Tooltip.Root open>
          <Tooltip.Trigger>Locked</Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content>Other can't be deleted</Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </Tooltip.Provider>
    ),
    "",
  ],
  [
    // #172: a slide-in panel is shadcn's Sheet, a Radix Dialog, so it has the same scroll lock.
    "Sheet (a slide-in panel)",
    () => (
      <Sheet open>
        <SheetContent side="left">
          <SheetTitle>Navigation</SheetTitle>
          <SheetDescription>The app's screens and your account menu.</SheetDescription>
        </SheetContent>
      </Sheet>
    ),
    "overflow: hidden",
  ],
  [
    // A new Radix primitive (#172), the account button's initial.
    "Avatar",
    () => (
      <Avatar.Root>
        <Avatar.Fallback>S</Avatar.Fallback>
      </Avatar.Root>
    ),
    "",
  ],
];

test.each(overlays)("%s adds no <style> element; its CSS is adopted while open", (_, ui, css) => {
  const { unmount } = render(ui());
  expectNoStyleElements();
  if (css) expect(adoptedCss()).toContain(css);
  unmount();
  if (css) expect(adoptedCss()).not.toContain(css);
  expectNoStyleElements();
});

test("Sonner adds its stylesheet as a constructed stylesheet, not a <style> element", async () => {
  // Imported here, after the stubs, because Sonner adds its CSS as soon as it loads.
  const { Toaster, toast } = await import("sonner");
  expect(adoptedCss()).toContain("[data-sonner-toaster]");

  render(<Toaster />);
  act(() => {
    toast("Refund linked");
  });
  expect(await screen.findByText("Refund linked")).toBeInTheDocument();
  expectNoStyleElements();
});
