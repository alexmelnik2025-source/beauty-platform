/**
 * The booking terms and the privacy policy as the salon reads them in the app: the small part of
 * Markdown the texts use, and the salon's own details marked inside the base text.
 * No React Native here — tested in Vitest (test/legal-text.test.ts).
 */
export interface LegalBlock {
  kind: 'title' | 'heading' | 'item' | 'text';
  text: string;
  /** "1." or "•" before a list item. */
  mark?: string;
}

const clean = (text: string) =>
  text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();

export function legalBlocks(markdown: string): LegalBlock[] {
  const blocks: LegalBlock[] = [];
  let open = false;
  let header = true;
  for (const line of markdown.split(/\r?\n/)) {
    const text = line.trim();
    if (!text) {
      open = false;
      header = true;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(text);
    const item = /^(\d+\.|[-*])\s+(.*)$/.exec(text);
    if (heading) {
      blocks.push({
        kind: heading[1]!.length === 1 ? 'title' : 'heading',
        text: clean(heading[2]!),
      });
      open = false;
    } else if (text.startsWith('|')) {
      // A table does not fit a phone: every row becomes one line, its header is dropped.
      const cells = text.split('|').map(clean).filter(Boolean);
      if (!header && !cells.every((cell) => /^:?-+:?$/.test(cell)))
        blocks.push({ kind: 'item', mark: '•', text: cells.join(' — ') });
      header = false;
      open = false;
    } else if (item) {
      const mark = /\d/.test(item[1]!) ? item[1]! : '•';
      blocks.push({ kind: 'item', mark, text: clean(item[2]!) });
      open = true;
    } else if (open) {
      const last = blocks[blocks.length - 1]!;
      last.text += ' ' + clean(text);
    } else {
      blocks.push({ kind: 'text', text: clean(text) });
      open = true;
    }
  }
  return blocks;
}

const DEADLINE = 'najpóźniej \\d+ \\p{L}+ przed wizytą|do rozpoczęcia wizyty';

/** Splits a line of the base text so the details filled in by the platform can be marked. */
export function markValues(
  text: string,
  values: (string | null | undefined)[],
): { text: string; filled: boolean }[] {
  const known = [...new Set(values.map((value) => value?.trim() ?? ''))]
    .filter((value) => value.length > 1)
    .sort((a, b) => b.length - a.length)
    .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'));
  const pattern = new RegExp(`(${[...known, DEADLINE].join('|')})`, 'gu');
  return text
    .split(pattern)
    .map((part, i) => ({ text: part, filled: i % 2 === 1 }))
    .filter((part) => part.text);
}
