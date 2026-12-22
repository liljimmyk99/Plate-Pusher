/**
 * Drag and drop (web/AGENTS.md, "Reordering"): real pointer, touch and keyboard
 * drags, which jsdom can't lay out. The ⋯ menu moves are covered per screen.
 */
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { makeExercise, makeGroup, makeRoutine, makeSuperset, makeVariant, makeVariation, straight } from "../support/library";
import { Api } from "../support/stack";
import { browserToday, startWorkout } from "../support/workouts";

/**
 * Finds a row's drag handle.
 * @param page - The page to look in.
 * @param name - The row's name.
 * @returns A locator for the handle.
 */
const handle = (page: Page, name: string) => page.getByRole("button", { name: `Drag ${name}`, exact: true });

/**
 * Waits for sheets, dialogs and dropped rows to stop moving, so positions are final.
 * @param page - The page to wait for.
 * @returns A promise that resolves when nothing is moving.
 */
const still = (page: Page) =>
  page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))));

/**
 * Finds the middle of an element. The element must be visible.
 * @param l - The element.
 * @returns Its centre, in page pixels.
 */
async function centre(l: Locator) {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/**
 * Drags `from` with the mouse until the pointer is `dy` from the centre of `to`.
 * @param page - The page to drag on.
 * @param from - The handle or row to pick up.
 * @param to - The element to drop on.
 * @param dy - Pixels below the centre of `to`; negative is above.
 */
async function drag(page: Page, from: Locator, to: Locator, dy = 0) {
  await to.scrollIntoViewIfNeeded();
  await from.scrollIntoViewIfNeeded();
  await still(page);
  const a = await centre(from);
  const b = await centre(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x, a.y + 8, { steps: 2 });
  await page.mouse.move(b.x, b.y + dy, { steps: 12 });
  await page.mouse.up();
}

/**
 * Moves a picked-up row one place. dnd-kit listens for keys a few milliseconds after the pickup, so
 * a press that quick is repeated.
 * @param page - The page with the picked-up row.
 * @param key - The arrow key to press.
 * @param announced - The announcement that shows the row has moved.
 * @returns A promise that resolves once the move is announced.
 */
const arrow = (page: Page, key: string, announced: string) =>
  expect(async () => {
    await page.keyboard.press(key);
    await expect(page.getByText(announced)).toBeAttached({ timeout: 1000 });
  }).toPass();

/**
 * Collects the Content Security Policy errors the page logs from now on.
 * @param page - The page to watch.
 * @returns The messages, filled in as they come.
 */
const watchCsp = (page: Page) => {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  return violations;
};

/**
 * Creates three leg exercises (Squat, Leg Press, Calf Raise), each with a 3 × 10 @ 100 variant.
 * @param api - The user's API client.
 * @returns The three variants, in that order.
 */
async function threeVariants(api: Api) {
  const out = [];
  for (const name of ["Squat", "Leg Press", "Calf Raise"]) {
    const e = await makeExercise(api, name, "Legs");
    out.push(await makeVariant(api, e.variations[0].id, straight(3, 10, 100)));
  }
  return out;
}

test("routines drag within a group, to another group, to an empty one and to No group; groups drag too", async ({ signedIn: page, account }) => {
  const csp = watchCsp(page);
  const api = await Api.as(account);
  const [v] = await threeVariants(api);
  const [legs, back, arms] = [await makeGroup(api, "Legs"), await makeGroup(api, "Back"), await makeGroup(api, "Arms")];
  for (const n of ["Legs A", "Legs B", "Legs C"]) await makeRoutine(api, n, [{ variant_id: v.id }], legs.id);
  await makeRoutine(api, "Back A", [{ variant_id: v.id }], back.id);
  /**
   * Makes a check of which routines a group holds, for `expect.poll`.
   * @param id - The group's id, or null for No group.
   * @returns A function that gets the group's routine names, in order.
   */
  const inGroup = (id: string | null) => async () =>
    (await api.json<{ items: { name: string; group_id: string | null }[] }>("GET", "/v1/routines")).items.filter((r) => r.group_id === id).map((r) => r.name);
  /**
   * Waits until a drop is saved and the handles work again.
   * @returns A promise that resolves when they do.
   */
  const settled = () => expect(handle(page, "Legs A")).toBeEnabled();

  await page.goto("/routines");
  await drag(page, handle(page, "Legs A"), handle(page, "Legs C"));
  await expect.poll(inGroup(legs.id)).toEqual(["Legs B", "Legs C", "Legs A"]);
  await settled();

  // Above Back A.
  await drag(page, handle(page, "Legs B"), handle(page, "Back A"), -12);
  await expect.poll(inGroup(back.id)).toEqual(["Legs B", "Back A"]);
  await expect(page.getByRole("region", { name: "Back" })).toContainText("Legs B");
  await settled();

  await drag(page, handle(page, "Legs C"), page.getByRole("link", { name: "Create a routine in Arms" }));
  await expect.poll(inGroup(arms.id)).toEqual(["Legs C"]);
  await settled();

  // No group only appears while a routine is dragged.
  await expect(page.getByRole("region", { name: "No group" })).toHaveCount(0);
  const a = await centre(handle(page, "Legs C"));
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x, a.y + 10, { steps: 3 });
  const b = (await page.getByRole("region", { name: "No group" }).getByRole("link", { name: "Create a routine" }).boundingBox())!;
  await page.mouse.move(b.x + 20, b.y + b.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect.poll(inGroup(null)).toEqual(["Legs C"]);

  await drag(page, handle(page, "Arms"), handle(page, "Legs"));
  await expect
    .poll(async () => (await api.json<{ items: { name: string }[] }>("GET", "/v1/routine-groups")).items.map((g) => g.name))
    .toEqual(["Arms", "Legs", "Back"]);
  expect(csp).toEqual([]);
  await api.dispose();
});

test("an exercise drags from the library panel to its place, and cards reorder by pointer and keyboard", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const [squat, press] = await threeVariants(api);
  const r = await makeRoutine(api, "Legs A", [{ variant_id: squat.id }, { variant_id: press.id }]);
  const cards = page.getByRole("article");
  const panel = page.getByRole("complementary", { name: "Exercise library" });

  await page.goto(`/routines/${r.id}`);
  const calf = panel.getByRole("button", { name: /^Calf Raise/ });
  await expect(calf).toBeVisible();
  // Let go over the panel: nothing happens.
  await drag(page, calf, panel.getByRole("button", { name: /^Squat/ }));
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await drag(page, calf, cards.nth(1), -30);
  await page.getByRole("dialog", { name: "Add to routine" }).getByRole("button", { name: "Add Calf Raise · 3 × 10" }).click();
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(1)).toHaveAccessibleName("2. Calf Raise");

  await drag(page, handle(page, "Squat"), handle(page, "Leg Press"));
  await expect(cards.nth(2)).toHaveAccessibleName("3. Squat");

  await handle(page, "Squat").focus();
  await still(page);
  await page.keyboard.press("Space");
  await arrow(page, "ArrowUp", "Squat is over Leg Press.");
  await page.keyboard.press("Space");
  await expect(cards.nth(1)).toHaveAccessibleName("2. Squat");

  await page.getByRole("button", { name: "Save routine" }).click();
  await expect(page).toHaveURL(/selected=/);
  const items = (await api.json("GET", `/v1/routines/${r.id}`)).items;
  expect(items.map((i: { variant: { display_name: string } }) => i.variant.display_name)).toEqual(["Calf Raise", "Squat", "Leg Press"]);
  await api.dispose();
});

test("one variation drags out of an opened exercise in the library panel, and every muscle-group chip is in reach", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const [squat] = await threeVariants(api);
  const curl = await makeExercise(api, "Curl", "Arms");
  const rope = await makeVariation(api, curl.id, "Rope", "Barbell");
  await makeVariant(api, rope.id, straight(4, 12, 40));
  const r = await makeRoutine(api, "Arms A", [{ variant_id: squat.id }]);
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto(`/routines/${r.id}`);

  const panel = page.getByRole("complementary", { name: "Exercise library" });
  await expect(panel.getByRole("button", { name: /^Curl/ })).toBeVisible();
  const chips = panel.getByRole("group", { name: "Filter by muscle group" });
  expect(await chips.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await chips.getByRole("button", { name: "Arms" }).click();
  await panel.getByRole("button", { name: /^Curl/ }).click();
  await drag(page, panel.getByRole("button", { name: "Rope" }), page.getByRole("article").first(), -30);

  const dialog = page.getByRole("dialog", { name: "Add to routine" });
  await expect(dialog.getByText("Which variation?")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Add Curl · Rope · 4 × 12" }).click();
  await expect(page.getByRole("article").first()).toHaveAccessibleName("1. Curl · Rope");
  await api.dispose();
});

test("Escape during a keyboard drag puts the row back and keeps the dialog open", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const members = [];
  for (const name of ["Curl", "Pushdown"]) members.push({ variationId: (await makeExercise(api, name)).variations[0].id, scheme: straight(3, 10, 30) });
  const s = await makeSuperset(api, members);
  const r = await makeRoutine(api, "Arms A", [{ superset_id: s.id }]);
  await page.goto(`/routines/${r.id}`);
  await page.getByRole("button", { name: "Edit superset" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Drag A · Curl" }).focus();
  await still(page);
  await page.keyboard.press("Space");
  await arrow(page, "ArrowDown", "A · Curl is over B · Pushdown.");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-dragging]")).toHaveCount(0);
  await expect(dialog.getByRole("listitem").first()).toHaveAccessibleName("A · Curl");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await api.dispose();
});

test("workout entries reorder by touch, keep the current entry, and stay after a reload @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const vs = await threeVariants(api);
  const r = await makeRoutine(api, "Legs A", vs.map((v) => ({ variant_id: v.id })));
  await startWorkout(api, await browserToday(page), r.id);
  await page.goto("/workout");
  await expect(page.getByRole("heading", { name: "Squat" })).toBeVisible();
  await page.getByRole("button", { name: "Workout menu" }).click();
  await page.getByRole("menuitem", { name: "Reorder" }).click();
  const rows = page.getByRole("list", { name: "Entries" }).getByRole("listitem");
  await expect(rows).toHaveText([/^Squat/, /^Leg Press/, /^Calf Raise/]);
  // The sheet slides in.
  await still(page);

  const a = await centre(handle(page, "Squat"));
  const b = await centre(handle(page, "Calf Raise"));
  const touch = await page.context().newCDPSession(page);
  /**
   * Sends a touch event at the dragged handle's x position.
   * @param type - The event to send.
   * @param y - The finger's y position; left out when it lifts.
   * @returns A promise that resolves when the event is sent.
   */
  const send = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
    touch.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x: a.x, y }] });
  await send("touchStart", a.y);
  for (let i = 1; i <= 10; i++) await send("touchMove", a.y + ((b.y - a.y) * i) / 10);
  await send("touchEnd");
  await expect(rows).toHaveText([/^Leg Press/, /^Calf Raise/, /^Squat/]);
  await expect
    .poll(async () => (await api.json("GET", "/v1/workouts/current")).workout.entries.map((e: { variant: { display_name: string } }) => e.variant.display_name))
    .toEqual(["Leg Press", "Calf Raise", "Squat"]);

  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Squat" })).toBeVisible();
  await expect(page.getByText(/entry 3 of 3/)).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "All entries" }).click();
  await expect(rows).toHaveText([/^Leg Press/, /^Calf Raise/, /^Squat/]);
  await api.dispose();
});
