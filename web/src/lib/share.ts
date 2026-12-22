/**
 * Share files (use case 21): the readable "copy text" ending in one
 * `pp-share:v<version>:` line (gzip + base64url of the share JSON, no
 * dependency), and reading one back: version 2 (tracking, load and notes per
 * variation) and version 1 (those on the exercise). The readable lines are for people only; the import
 * reads the last line, never them.
 */
import type { Schemas } from "@/api";
import { longDateLabel } from "./dates";
import { variantLabel, schemeLabel } from "./scheme";
import { formatDuration, formatWeight, type LoadType } from "./weight";

export type ShareFile = Schemas["ShareFile"];
type ShareExercise = Schemas["ShareExercise"];
type ShareVariant = Schemas["ShareVariant"];
type ShareSegment = Schemas["ShareSegment"];

export const SHARE_PREFIX = "pp-share:";
export const SHARE_VERSION = 2;
/** Decoding stops after this many bytes of JSON. */
export const MAX_SHARE_BYTES = 1024 * 1024;

export type ShareErrorKind = "cut_off" | "newer" | "invalid" | "too_large";
const MESSAGES: Record<ShareErrorKind, string> = {
  cut_off: "The share line is cut off. Ask the sender for the file instead.",
  newer: "This share is from a newer version of Plate Pusher",
  invalid: "This isn't a Plate Pusher share.",
  too_large: "This share is too large to import (over 1 MB).",
};

export class ShareError extends Error {
  readonly kind: ShareErrorKind;
  /**
   * Builds an error whose message can be shown as it is.
   *
   * @param kind - What is wrong with the share.
   */
  constructor(kind: ShareErrorKind) {
    super(MESSAGES[kind]);
    this.name = "ShareError";
    this.kind = kind;
  }
}

/**
 * Reads a stream to its end, giving up past a size so a small share can't unpack into a huge one.
 *
 * @param stream - The stream to read.
 * @param limit - The most bytes to accept.
 * @returns Everything read; throws a `too_large` ShareError past the limit.
 */
async function readAll(stream: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      void reader.cancel().catch(() => {});
      throw new ShareError("too_large");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/**
 * Runs bytes through a compression or decompression stream.
 *
 * @param bytes - The input.
 * @param t - The stream to run them through.
 * @param limit - The most bytes of output to accept.
 * @returns The output.
 */
async function pipe(bytes: Uint8Array, t: CompressionStream | DecompressionStream, limit: number): Promise<Uint8Array> {
  const writer = t.writable.getWriter();
  // Not awaited: the writes finish as the reads drain (backpressure).
  void writer.write(bytes as Uint8Array<ArrayBuffer>).then(() => writer.close()).catch(() => {});
  return readAll(t.readable as ReadableStream<Uint8Array>, limit);
}

/**
 * Encodes bytes as base64url without padding.
 *
 * @param bytes - The bytes.
 * @returns The text.
 */
function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/**
 * Decodes base64url, with or without padding.
 *
 * @param text - The text; `atob` throws when it isn't valid.
 * @returns The bytes.
 */
function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replaceAll("-", "+").replaceAll("_", "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/**
 * `pp-share:v<version>:` + base64url(gzip(JSON)).
 *
 * @param share - The share file.
 * @returns The line.
 */
export async function encodeShareLine(share: ShareFile): Promise<string> {
  const gz = await pipe(new TextEncoder().encode(JSON.stringify(share)), new CompressionStream("gzip"), Infinity);
  return `${SHARE_PREFIX}v${share.version}:${toBase64Url(gz)}`;
}

/**
 * Checks the parsed JSON is a share this app reads.
 *
 * @param json - The parsed JSON.
 * @returns The same value, typed; throws a ShareError when it is something else or from a newer
 *   version.
 */
function asShare(json: unknown): ShareFile {
  const s = json as Partial<ShareFile> | null;
  if (!s || typeof s !== "object" || s.format !== "plate-pusher-share" || typeof s.version !== "number") throw new ShareError("invalid");
  if (s.version > SHARE_VERSION) throw new ShareError("newer");
  return s as ShareFile;
}

/**
 * Reads a share line (`pp-share:v1:…` or `v2`). Throws a ShareError.
 *
 * @param line - The line.
 * @returns The share file.
 */
export async function decodeShareLine(line: string): Promise<ShareFile> {
  const m = /^pp-share:v(\d+):(\S*)$/.exec(line.trim());
  if (!m) throw new ShareError("cut_off");
  if (Number(m[1]) > SHARE_VERSION) throw new ShareError("newer");
  let json: string;
  try {
    const gz = fromBase64Url(m[2]);
    json = new TextDecoder().decode(await pipe(gz, new DecompressionStream("gzip"), MAX_SHARE_BYTES));
  } catch (e) {
    throw e instanceof ShareError ? e : new ShareError("cut_off");
  }
  try {
    return asShare(JSON.parse(json));
  } catch (e) {
    throw e instanceof ShareError ? e : new ShareError("invalid");
  }
}

/**
 * Finds a share in pasted text or a file's text: a `pp-share:` line anywhere in it, or share JSON.
 * Null means "not a share" (the table import handles it).
 *
 * @param text - The pasted text or the file's text.
 * @returns The share file, or null. Throws a ShareError when it is a share that can't be read.
 */
export async function detectShare(text: string): Promise<ShareFile | null> {
  const line = text.split(/\r?\n/).find((l) => l.trim().startsWith(SHARE_PREFIX));
  if (line) return decodeShareLine(line);
  const t = text.trim();
  if (!t.startsWith("{")) return null;
  let json: unknown;
  try {
    json = JSON.parse(t);
  } catch {
    return null;
  }
  if ((json as { format?: unknown } | null)?.format !== "plate-pusher-share") return null;
  if (t.length > MAX_SHARE_BYTES) throw new ShareError("too_large");
  return asShare(json);
}

// ---- readable text ----

const KIND_WORD = { routine: "routine", exercise: "exercise", workout: "workout", library: "exercise library" } as const;

/**
 * The share's own title: the routine, exercise or workout name. Falls back to a general word when
 * it has none.
 *
 * @param s - The share file.
 * @returns The title.
 */
export function shareTitle(s: ShareFile): string {
  if (s.kind === "routine") return s.routine?.name ?? "Routine";
  if (s.kind === "workout") return s.workout?.routine_name ?? "Empty workout";
  if (s.kind === "library") return "All exercises";
  return s.exercises[0]?.name ?? "Exercise";
}

/**
 * A name made safe for a file name: "Push A" → "push-a".
 *
 * @param text - The name.
 * @returns Lowercase letters, digits and hyphens, or "share" when nothing is left.
 */
export function slug(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "share";
}

/**
 * The file name a share downloads as.
 *
 * @param s - The share file.
 * @returns The name, e.g. "plate-pusher-routine-push-a.json".
 */
export const shareFileName = (s: ShareFile) => `plate-pusher-${s.kind}-${slug(shareTitle(s))}.json`;

type Found = { ex: ShareExercise; vn: Schemas["ShareVariation"]; variation: string | null; v: ShareVariant };

/**
 * Tracking and load live on the variation (version 2) or the exercise (version 1).
 *
 * @param f - The file's exercise and variation.
 * @returns The tracking type, `weight_reps` when the file has none.
 */
const trackingOf = (f: Pick<Found, "ex" | "vn">) => f.vn.tracking ?? f.ex.tracking ?? "weight_reps";
/**
 * What a file variation's weights mean, found the same way as its tracking.
 *
 * @param f - The file's exercise and variation.
 * @returns The load type, `weighted` when the file has none.
 */
const loadOf = (f: Pick<Found, "ex" | "vn">) => f.vn.load ?? f.ex.load ?? "weighted";

/**
 * Every variant in a share by its ref, with the exercise and variation it belongs to.
 *
 * @param s - The share file.
 * @returns The variants by ref.
 */
function index(s: ShareFile): Map<string, Found> {
  const map = new Map<string, Found>();
  for (const ex of s.exercises) for (const vn of ex.variations) for (const v of vn.variants) map.set(v.ref, { ex, vn, variation: shareVariationName(s, ex, vn), v });
  return map;
}

/**
 * A file variation's name: null when unnamed, as is a version 1 file's only variation named
 * "Standard" (the server reads it that way too).
 *
 * @param s - The share file, for its version.
 * @param ex - The exercise in the file.
 * @param vn - The variation in the file.
 * @returns The name, or null.
 */
export function shareVariationName(s: Pick<ShareFile, "version">, ex: ShareExercise, vn: Schemas["ShareVariation"]): string | null {
  if (vn.name === null) return null;
  return s.version === 1 && ex.variations.length === 1 && vn.name.toLowerCase() === "standard" ? null : vn.name;
}

/**
 * The variant with this ref, its variation's shown name and its tracking.
 *
 * @param s - The share file.
 * @param ref - The variant's ref in the file.
 * @returns What was found, or undefined for an unknown ref.
 */
export function shareVariant(s: ShareFile, ref: string) {
  const f = index(s).get(ref);
  return f && { ...f, tracking: trackingOf(f) };
}

/**
 * The scheme (and target load when weights are shared), as the routine editor writes it.
 *
 * @param f - The variant, with its exercise and variation.
 * @param weights - Whether to add the target load.
 * @returns The label.
 */
function labelOf(f: Found, weights: boolean): string {
  const v = f.v;
  const full = {
    style: v.style,
    sets: v.sets,
    reps: v.reps,
    to_failure: v.to_failure,
    target_weight: v.target_weight ?? 0,
    target_seconds: v.target_seconds,
    tracking: trackingOf(f),
    load: loadOf(f),
    steps: v.steps.map((s) => ({ reps: s.reps, to_failure: s.to_failure, target_weight: s.target_weight ?? 0 })),
  };
  return weights ? variantLabel(full) : schemeLabel(full);
}

/**
 * A variant's exercise as people read it.
 *
 * @param f - The variant, with its exercise and variation.
 * @returns "Exercise · Variation", or the exercise alone when the variation is unnamed.
 */
const nameOf = (f: Found) => (f.variation === null ? f.ex.name : `${f.ex.name} · ${f.variation}`);

/**
 * One segment as shorthand: "10@135", "8F@135", or just the count without weights.
 *
 * @param g - The segment.
 * @param load - What its weight means.
 * @param weights - Whether to include the weight.
 * @returns The text.
 */
function segmentText(g: ShareSegment, load: LoadType, weights: boolean): string {
  const n = g.reps != null ? String(g.reps) : g.seconds != null ? formatDuration(g.seconds) : "";
  const count = `${n}${g.to_failure ? "F" : ""}`;
  return weights && g.weight != null ? `${count}@${formatWeight(g.weight, load)}` : count;
}

/**
 * "135 × 10, 10, 9" for sets at one weight, otherwise each set in full.
 *
 * @param sets - The logged sets.
 * @param load - What their weights mean.
 * @param weights - Whether to include weights.
 * @returns The text, empty with no sets.
 */
function setsText(sets: Schemas["ShareSet"][], load: LoadType, weights: boolean): string {
  const single = sets.every((s) => s.segments.length === 1 && s.segments[0].reps != null && !s.segments[0].to_failure);
  const w = new Set(sets.map((s) => s.segments[0]?.weight));
  if (single && w.size === 1 && weights && sets[0]?.segments[0].weight != null) {
    return `${formatWeight(sets[0].segments[0].weight, load)} × ${sets.map((s) => s.segments[0].reps).join(", ")}`;
  }
  return sets.map((s) => s.segments.map((g) => segmentText(g, load, weights)).join(" > ")).join(", ");
}

/**
 * A count with its word: "1 item", "3 items".
 *
 * @param n - The count.
 * @param w - The word, in the singular.
 * @returns The text, with a plain "s" for the plural.
 */
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/**
 * The readable lines (no share line): what a person sees when it is pasted in a chat.
 *
 * @param s - The share file.
 * @returns The lines.
 */
export function shareLines(s: ShareFile): string[] {
  const found = index(s);
  const weights = s.includes_weights;
  const body: string[] = [];
  let count = 0;
  if (s.kind === "routine" && s.routine) {
    count = s.routine.items.length;
    s.routine.items.forEach((ref, i) => {
      const sup = s.supersets.find((x) => x.ref === ref);
      if (sup) {
        const parts = sup.members.map((m) => found.get(m)).filter((f): f is Found => !!f).map((f) => `${nameOf(f)} ${labelOf(f, weights)}`);
        body.push(`${i + 1}. Superset: ${parts.join(" + ")}`);
      } else {
        const f = found.get(ref);
        if (f) body.push(`${i + 1}. ${nameOf(f)}: ${labelOf(f, weights)}`);
      }
    });
  } else if (s.kind === "exercise") {
    const ex = s.exercises[0];
    for (const vn of ex?.variations ?? []) {
      count += vn.variants.length;
      const variation = shareVariationName(s, ex, vn);
      for (const v of vn.variants) body.push(`- ${variation ?? ex.name}: ${labelOf({ ex, vn, variation, v }, weights)}`);
    }
  } else if (s.workout) {
    count = s.workout.entries.length;
    s.workout.entries.forEach((e, i) => {
      if (e.superset) {
        const sup = s.supersets.find((x) => x.ref === e.superset);
        const names = (sup?.members ?? []).map((m) => found.get(m)).filter((f): f is Found => !!f).map(nameOf);
        body.push(`${i + 1}. Superset: ${names.join(" + ")}`);
      } else {
        const f = e.variant ? found.get(e.variant) : undefined;
        if (f) body.push(`${i + 1}. ${nameOf(f)}: ${setsText(e.sets, loadOf(f), weights) || "no sets"}`);
      }
    });
  }
  const head =
    s.kind === "workout" && s.workout
      ? `${shareTitle(s)} · a Plate Pusher workout from ${longDateLabel(s.workout.date)}`
      : `${shareTitle(s)} · a Plate Pusher ${KIND_WORD[s.kind]}`;
  const sub = s.kind === "exercise" ? plural(count, "variant") : plural(count, "item");
  return [head, `${sub} · ${weights ? "weights in lb" : "weights left out"}`, "", ...body];
}

/**
 * What gets copied: the readable lines, a hint and the one `pp-share:` line.
 *
 * @param s - The share file.
 * @returns The text.
 */
export async function shareText(s: ShareFile): Promise<string> {
  return [...shareLines(s), "", "To import, paste this whole message on the Import tab in Plate Pusher.", await encodeShareLine(s)].join("\n");
}

/**
 * "Push A · 6 items · 9 exercises" for the dialog's summary.
 *
 * @param s - The share file.
 * @returns The summary.
 */
export function shareSummary(s: ShareFile): string {
  const variants = s.exercises.reduce((n, e) => n + e.variations.reduce((m, v) => m + v.variants.length, 0), 0);
  const items = s.kind === "routine" ? plural(s.routine?.items.length ?? 0, "item") : s.kind === "workout" ? plural(s.workout?.entries.length ?? 0, "entry").replace("entrys", "entries") : plural(variants, "variant");
  return `${shareTitle(s)} · ${items} · ${plural(s.exercises.length, "exercise")}`;
}
