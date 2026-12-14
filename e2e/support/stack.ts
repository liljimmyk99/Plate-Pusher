/**
 * The pieces of the e2e stack (compose.yml) that tests drive directly: the
 * API's `user add` CLI (how accounts are made, with test-generated passwords),
 * an API client for arranging and checking data, and a database tool for the
 * one thing no route can do (ageing a session past its 30 days).
 */
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { request, type APIRequestContext } from "@playwright/test";

/** The e2e stack; `E2E_BASE_URL` points the seed at another API (scripts/web.sh). */
export const BASE_URL = process.env.E2E_BASE_URL ?? "https://localhost:18443";
/** The same stack under a name that isn't `localhost`, which gets HSTS. */
export const HSTS_URL = BASE_URL.replace("//localhost:", "//plate-pusher.localhost:");
const E2E_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

/** `docker compose ...` for this stack (project plate-pusher-e2e). */
export function compose(...args: string[]): string {
  return composeWithInput(undefined, ...args);
}

/** Like `compose`, with `input` on the command's stdin. */
export function composeWithInput(input: string | undefined, ...args: string[]): string {
  return execFileSync("docker", ["compose", ...args], {
    cwd: E2E_DIR,
    encoding: "utf8",
    input,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
}

export interface TestAccount {
  username: string;
  password: string;
  name?: string;
}

/** A fresh username, unique per call: `label-xxxxxxxx`. */
export function newUsername(label = "user"): string {
  return `${label}-${randomUUID().slice(0, 8)}`;
}

/** A generated test password (never a real one), well over the 12-character minimum. */
export function newPassword(): string {
  return `pw-${randomBytes(12).toString("base64url")}`;
}

export interface AccountOptions {
  role?: "admin" | "member";
  /**
   * Whether the account has chosen its split already (default true: most
   * specs start on Today). false leaves first sign-in to the onboarding screen.
   */
  onboarded?: boolean;
  /** `--must-change`: they choose their own password at first sign-in. */
  mustChange?: boolean;
  name?: string;
}

/**
 * Adds a user with the real admin CLI, `api user add`, the way the first admin
 * is made. The password goes in on stdin, as the CLI reads it when not on a terminal.
 */
export function addUser(account: Pick<TestAccount, "username" | "password">, opts: AccountOptions = {}): void {
  const args = ["exec", "-T", "api", "/api", "user", "add", "--username", account.username, "--role", opts.role ?? "member"];
  if (opts.name) args.push("--name", opts.name);
  if (opts.mustChange) args.push("--must-change");
  try {
    composeWithInput(`${account.password}\n`, ...args);
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr ?? "";
    throw new Error(`api user add ${account.username} failed: ${stderr.trim() || String(err)}`);
  }
}

/** A new user with a generated username and test password, added with the CLI. */
export function createAccount(label = "user", opts: AccountOptions = {}): TestAccount {
  const account: TestAccount = { username: newUsername(label), password: newPassword(), name: opts.name };
  addUser(account, opts);
  if (opts.onboarded !== false && !opts.mustChange) onboardSync(account);
  return account;
}

/** `curl` against the stack, synchronously (createAccount is synchronous). */
function curlJson(method: string, path: string, body: unknown, token?: string): unknown {
  const args = ["-sk", "-X", method, `${BASE_URL}${path}`, "-H", "Content-Type: application/json", "--data-binary", "@-"];
  if (token) args.push("-H", `Authorization: Bearer ${token}`);
  const out = execFileSync("curl", args, { encoding: "utf8", input: JSON.stringify(body) });
  return out ? JSON.parse(out) : null;
}

/** Skips first sign-in's split choice (Custom: no groups) through the API. */
export function onboardSync(account: Pick<TestAccount, "username" | "password">, split = "custom"): void {
  const res = curlJson("POST", "/v1/auth/login", { username: account.username, password: account.password }) as { token?: string };
  if (!res?.token) throw new Error(`sign-in as ${account.username} failed while onboarding`);
  const me = curlJson("POST", "/v1/onboarding", { split, weekly_goal: 3 }, res.token) as { onboarded?: boolean };
  curlJson("POST", "/v1/auth/logout", {}, res.token);
  if (!me?.onboarded) throw new Error(`onboarding ${account.username} failed: ${JSON.stringify(me)}`);
}

/** `POST /v1/auth/login`, as is: the response, for checking refusals. */
export async function login(username: string, password: string) {
  const ctx = await request.newContext({ baseURL: BASE_URL, ignoreHTTPSErrors: true });
  try {
    const res = await ctx.post("/v1/auth/login", { data: { username, password } });
    return {
      status: res.status(),
      headers: res.headers(),
      body: (await res.json().catch(() => null)) as Record<string, unknown> | null,
    };
  } finally {
    await ctx.dispose();
  }
}

/**
 * Moves a session's start back by `days` in the database, through the
 * compose `dbtool` service (Node's built-in SQLite on the API's volume, while
 * the API keeps running; WAL allows the second writer). Sessions are found by
 * the SHA-256 of their token, as the API stores them.
 */
export function ageSession(sessionToken: string, days: number): void {
  const out = compose(
    "run", "--rm", "-T", "-e", `TOKEN=${sessionToken}`, "-e", `DAYS=${days}`, "dbtool", "node", "-e",
    `const { DatabaseSync } = require("node:sqlite");
     const { createHash } = require("node:crypto");
     const db = new DatabaseSync("/data/plate-pusher.db");
     db.exec("PRAGMA busy_timeout = 5000");
     const hash = createHash("sha256").update(process.env.TOKEN).digest();
     const r = db.prepare("UPDATE sessions SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?) WHERE token_hash = ?")
       .run("-" + process.env.DAYS + " days", hash);
     console.log(r.changes);`,
  );
  if (out.trim().split("\n").pop() !== "1") throw new Error(`expected to age one session, got: ${out}`);
}

/** The API as whoever holds a session token, for checking what the UI did. */
export class Api {
  private readonly ctx: APIRequestContext;

  // A plain field, not a parameter property: `npm run seed` runs this file
  // with Node's type stripping, which doesn't support those.
  private constructor(ctx: APIRequestContext) {
    this.ctx = ctx;
  }

  /** Signs in with the account's password: its own session, like another device. */
  static async as(account: Pick<TestAccount, "username" | "password">): Promise<Api> {
    const res = await login(account.username, account.password);
    if (res.status !== 200) throw new Error(`sign-in as ${account.username} failed: ${res.status}`);
    return Api.withToken((res.body as { token: string }).token);
  }

  static async withToken(sessionToken: string): Promise<Api> {
    const ctx = await request.newContext({
      baseURL: BASE_URL,
      ignoreHTTPSErrors: true,
      extraHTTPHeaders: { authorization: `Bearer ${sessionToken}` },
    });
    return new Api(ctx);
  }

  async get(path: string) {
    return this.ctx.get(path);
  }

  /**
   * Sends a JSON request and returns the parsed body. Fails on any status
   * other than `expect` (default: any 2xx).
   */
  async json<T = any>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, data?: unknown, expect?: number): Promise<T> {
    const res = await this.ctx.fetch(path, { method, data });
    const ok = expect ? res.status() === expect : res.ok();
    if (!ok) throw new Error(`${method} ${path} = ${res.status()}: ${await res.text()}`);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  async dispose() {
    await this.ctx.dispose();
  }
}
