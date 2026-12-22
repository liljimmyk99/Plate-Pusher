/**
 * M5 gate: nightly backups (docs/backups.md, issue #64). `api backup now`
 * writes a complete snapshot into the backup folder, and Admin → Status shows
 * it. Rotation and failed runs are covered by the backend's unit tests.
 */
import { expect, signIn, test } from "../support/fixtures";
import { Api, compose, createAccount } from "../support/stack";

/**
 * Runs `api backup now` in the stack. Throws when its output isn't as expected.
 * @returns The path of the file it wrote and its size in bytes.
 */
function backupNow(): { path: string; size: number } {
  const out = compose("exec", "-T", "api", "/api", "backup", "now");
  const m = /wrote (\/backups\/plate-pusher-\d{8}T\d{6}Z-manual\.db) \((\d+) bytes\)/.exec(out);
  if (!m) throw new Error(`unexpected backup output: ${out}`);
  return { path: m[1], size: Number(m[2]) };
}

test("`api backup now` writes a snapshot and Status shows it", async ({ page }) => {
  const admin = createAccount("boss", { role: "admin" });
  const snap = backupNow();
  expect(snap.size).toBeGreaterThan(0);
  // The snapshot is a finished file in the backup folder; no temporary file is left.
  const files = listBackups();
  expect(files).toContain(snap.path.replace("/backups/", ""));
  // Manual snapshots (`api backup now`, Settings → Backups) end in -manual; nightly ones don't.
  expect(files.every((f) => /^plate-pusher-\d{8}T\d{6}Z(-manual)?\.db$/.test(f))).toBe(true);
  expect(files.length).toBeLessThanOrEqual(14);

  const api = await Api.as(admin);
  const s = await api.json<{ backups_enabled: boolean; last_backup: { at: string; size_bytes: number } | null }>(
    "GET",
    "/v1/admin/status",
  );
  expect(s.backups_enabled).toBe(true);
  expect(s.last_backup).not.toBeNull();
  // The newest snapshot is at least as new as the one we took.
  const stamp = /(\d{8}T\d{6}Z)/.exec(snap.path)![1];
  const taken = Date.parse(
    `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`,
  );
  expect(Date.parse(s.last_backup!.at)).toBeGreaterThanOrEqual(taken);
  await api.dispose();

  await signIn(page, admin, "/admin");
  await page.getByRole("tab", { name: "Status" }).click();
  const status = page.getByLabel("Server status");
  await expect(status).toContainText(/Last backup\s*\w{3} \d{1,2} · [\d.]+ (B|KB|MB)/);
});

/**
 * Lists the API's backup folder, via the dbtool container.
 * @returns The file names.
 */
function listBackups(): string[] {
  const out = compose("run", "--rm", "-T", "dbtool", "node", "-e",
    `console.log(JSON.stringify(require("node:fs").readdirSync("/backups")))`);
  return JSON.parse(out.trim().split("\n").pop()!) as string[];
}
