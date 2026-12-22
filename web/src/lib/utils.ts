import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// text-meta is our font size (index.css); without this tailwind-merge reads it as a colour.
const twMerge = extendTailwindMerge({ extend: { theme: { text: ["meta"] } } });

/**
 * Joins class names and lets later Tailwind classes override earlier ones.
 *
 * @param inputs - Class names, or the arrays and objects `clsx` takes.
 * @returns The class string.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
