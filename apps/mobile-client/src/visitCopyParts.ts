/**
 * Splits the copy of the visits over several values of the secure storage: iOS keeps about 2 KB
 * in one. Every part carries the stamp of its save, so a save that was cut short is not read.
 * No React Native here — tested in Vitest (test/visit-copy-parts.test.ts).
 */
const PART_CHARS = 1_800;
/** Ten visits take about four parts. A longer text is not saved. */
export const MAX_PARTS = 12;

/** Only ASCII, so that a character is a byte and no letter is cut in two. */
const ascii = (text: string) =>
  text.replace(/[^\x20-\x7e]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

export function splitCopy(json: string, stamp: string): { head: string; parts: string[] } | null {
  const text = ascii(json);
  const count = Math.ceil(text.length / PART_CHARS);
  if (!count || count > MAX_PARTS) return null;
  return {
    head: `${stamp}:${count}`,
    parts: Array.from(
      { length: count },
      (_, i) => `${stamp}:${text.slice(i * PART_CHARS, (i + 1) * PART_CHARS)}`,
    ),
  };
}

/** How many parts a saved head announces, and their stamp; null for a damaged one. */
export function readHead(head: string | null): { stamp: string; count: number } | null {
  const match = /^([a-z0-9]+):(\d{1,2})$/.exec(head ?? '');
  const count = Number(match?.[2]);
  return match && count >= 1 && count <= MAX_PARTS ? { stamp: match[1]!, count } : null;
}

export function joinCopy(stamp: string, parts: (string | null)[]): string | null {
  const start = `${stamp}:`;
  if (!parts.every((part) => part?.startsWith(start))) return null;
  return parts.map((part) => part!.slice(start.length)).join('');
}
