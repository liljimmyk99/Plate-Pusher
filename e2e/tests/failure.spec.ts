/**
 * Sets to failure: plan 3 × Failure, log it with and without a count, and
 * import a row whose last set is to failure. Generic names only.
 */
import { expect, heading, test } from "../support/fixtures";
import { makeExercise, makeRoutine } from "../support/library";
import { Api } from "../support/stack";

test("a routine to failure is logged with and without a count @phone", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  const curl = await makeExercise(api, "Curl");
  const variant = await api.json<any>("POST", "/v1/variants", {
    variation_id: curl.variations[0].id,
    style: "straight",
    sets: 3,
    to_failure: true,
    target_weight: 3000,
  });
  await makeRoutine(api, "Arms A", [{ variant_id: variant.id }]);

  await page.goto("/");
  await page.getByRole("button", { name: "Start Arms A" }).click();
  await expect(page.getByText("3 × Failure @ 30")).toBeVisible();
  await expect(page.getByRole("button", { name: "To failure, set 1" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Done, set 1" }).click();
  await expect(page.getByRole("listitem", { name: "Set 1 done: 30 × Failure" })).toBeVisible();
  await page.getByLabel("Reps, set 2").fill("8");
  await page.getByRole("button", { name: "Done, set 2" }).click();
  await expect(page.getByRole("listitem", { name: "Set 2 done: 30 × 8 (failure)" })).toBeVisible();
  // The count isn't carried on to the next set.
  await expect(page.getByLabel("Reps, set 3")).toHaveValue("");
});

test("imports a row whose last set is to failure", async ({ signedIn: page, account }) => {
  const api = await Api.as(account);
  await makeExercise(api, "Curl");
  await page.goto("/import");
  const file = ["| Date | Name | Amount | Weight |", "|---|---|---|---|", "| 2026-03-02 | Curl | 12x10xMax | 30 |", ""].join("\n");
  await page.getByLabel("Choose a file to import").setInputFiles({ name: "log.md", mimeType: "text/plain", buffer: Buffer.from(file) });
  await expect(heading(page)).toHaveText("Review import");
  await expect(page.getByRole("table", { name: "Parsed rows" })).toContainText("3 sets: 12, 10, Failure @ 30");
  await page.getByRole("button", { name: /^Import \d+ workouts?$/ }).click();
  await expect(heading(page)).toHaveText("Import done");

  const csv = await (await api.get("/v1/exports/workouts.csv")).text();
  expect(csv).toContain("12x10xF");
});
