/**
 * Apple platforms use ⌘ where others use Ctrl.
 *
 * @returns True on a Mac, iPhone or iPad.
 */
export const isApplePlatform = () => /Mac|iPhone|iPad/.test(navigator.userAgent);
