import type { Schemas } from "../api";

/**
 * What the shell calls the signed-in user: their display name, else their username.
 *
 * @param me - The signed-in user, or undefined while loading.
 * @returns The name, or "Your account" when neither is known.
 */
export function displayName(me: Schemas["Me"] | undefined): string {
  return me?.display_name?.trim() || me?.username || "Your account";
}

/**
 * Up to two initials for the avatar: "Alex Lee" → "AL", "sam" → "S".
 *
 * @param name - The name to shorten.
 * @returns The initials in capitals, or "?" when the name has no letters or digits.
 */
export function initials(name: string): string {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase() || "?";
}

/**
 * Whether the user can open the admin panel.
 *
 * @param me - The signed-in user, or undefined while loading.
 * @returns True for an admin.
 */
export const isAdmin = (me: Schemas["Me"] | undefined) => me?.role === "admin";

/**
 * The user's role in words.
 *
 * @param me - The signed-in user, or undefined while loading.
 * @returns "Admin" or "Member".
 */
export const roleLabel = (me: Schemas["Me"] | undefined) => (isAdmin(me) ? "Admin" : "Member");
