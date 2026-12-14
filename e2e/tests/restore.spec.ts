/**
 * M5 gate: restore from a snapshot (docs/backups.md, issue #66). Take a
 * snapshot, change the data, restore it with scripts/restore.sh, and check the
 * data and sign-in are as they were at the snapshot.
 *
 * Restoring rolls the whole stack's database back, so this spec only relies
 * on accounts it makes itself; every other spec makes its own accounts too.
 */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, heading, signIn, test } from "../support/fixtures";
import { makeExercise } from "../support/library";
import { Api, compose, createAccount, login } from "../support/stack";

const E2E_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const RESTORE = join(E2E_DIR, "..", "scripts", "restore.sh");

test("a snapshot restores the data and sign-in as they were", async ({ page }) => {
  test.setTimeout(120_000);
  const kept = createAccount("kept");
  const keptApi = await Api.as(kept);
  await makeExercise(keptApi, "Bench Press", "Chest");
  await keptApi.dispose();

  const out = compose("exec", "-T", "api", "/api", "backup", "now");
  const snapshot = /\/backups\/(plate-pusher-\d{8}T\d{6}Z-manual\.db)/.exec(out)![1];

  // After the snapshot: a new account, and a change to the kept one's data.
  const later = createAccount("later");
  const api = await Api.as(kept);
  await makeExercise(api, "Cable Row", "Back");
  await api.dispose();

  execFileSync(RESTORE, ["--project-dir", E2E_DIR, "--yes", snapshot], { stdio: "pipe" });

  // The account from after the snapshot is gone; the kept one signs in.
  expect((await login(later.username, later.password)).status).toBe(401);
  await signIn(page, kept, "/exercises");
  await expect(heading(page)).toHaveText("Exercises");
  await expect(page.getByText("Bench Press")).toBeVisible();
  await expect(page.getByText("Cable Row")).toHaveCount(0);
});
