/** WCAG colour maths for 6-digit hex colours ("#rrggbb"). */

export const HEX_RE = /^#[0-9a-f]{6}$/i;

/**
 * One channel of a colour, linearised as WCAG's luminance formula needs.
 *
 * @param hex - The colour.
 * @param i - Where the channel's two digits start: 1 red, 3 green, 5 blue.
 * @returns The channel, 0 to 1.
 */
function channel(hex: string, i: number): number {
  const c = parseInt(hex.slice(i, i + 2), 16) / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * Relative luminance (WCAG 2.x).
 *
 * @param hex - The colour.
 * @returns The luminance, from 0 (black) to 1 (white).
 */
export function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}

/**
 * Contrast ratio between two colours, 1 to 21.
 *
 * @param a - One colour.
 * @param b - The other; the order doesn't matter.
 * @returns The ratio.
 */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Mixes `hex` toward white by `amount` (0 to 1).
 *
 * @param hex - The colour.
 * @param amount - How far toward white.
 * @returns The mixed colour.
 */
export function lighten(hex: string, amount: number): string {
  /**
   * Mixes one channel toward white.
   *
   * @param i - Where the channel's two digits start.
   * @returns The new channel as two hex digits.
   */
  const mix = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16);
    return Math.round(c + (255 - c) * amount)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${mix(1)}${mix(3)}${mix(5)}`;
}
