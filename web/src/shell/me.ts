import type { Schemas } from "../api";

/** What the shell calls the signed-in user: their display name, else their username. */
export function displayName(me: Schemas["Me"] | undefined): string {
  return me?.display_name?.trim() || me?.username || "Your account";
}

/** Up to two initials for the avatar: "Alex Lee" → "AL", "sam" → "S". */
export function initials(name: string): string {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase() || "?";
}

export const isAdmin = (me: Schemas["Me"] | undefined) => me?.role === "admin";

export const roleLabel = (me: Schemas["Me"] | undefined) => (isAdmin(me) ? "Admin" : "Member");
