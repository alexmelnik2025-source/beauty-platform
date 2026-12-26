/**
 * The longest body of a push. An iPhone shows about four lines on the lock screen and an opened
 * Android notification a few more: 150 characters are read on both without opening the app.
 */
export const PUSH_BODY_MAX = 150;
/** The longest title: phones cut it at the end, so what matters stands first. */
export const PUSH_TITLE_MAX = 60;

const FIRST_NAME_MAX = 24;
const SEPARATOR = ' · ';
const graphemes = new Intl.Segmenter();

/** At most `max` characters, a longer text ends with "…" (an emoji or an accent is never split). */
export function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  let kept = '';
  for (const { segment } of graphemes.segment(text)) {
    if (kept.length + segment.length > max - 1) break;
    kept += segment;
  }
  return `${kept.trimEnd()}…`;
}

/**
 * How a push to the salon's staff names a client (owner 26.12.2026): the first name without the
 * surname, because a locked screen is read by anyone. The first word of the stored name; null when
 * there is no name: nothing stored, an erased client ("—"), or a phone or e-mail typed as the name.
 */
export function firstName(fullName: string | null | undefined): string | null {
  const word = fullName?.trim().split(/\s+/u)[0] ?? '';
  return /\p{L}/u.test(word) && !word.includes('@') ? shorten(word, FIRST_NAME_MAX) : null;
}

/** A name or a service: shortened to `max` when the whole body does not fit. */
interface TextField {
  text: string;
  max: number;
}
/** A list: what does not fit is counted at its end ("Pomada ×2, Szampon ×1, +3"). */
interface ListField {
  items: string[];
  label?: string;
  separator?: string;
}
/** A plain string (a time, an amount, a first name) is never shortened. */
export type PushField = string | TextField | ListField | null | undefined;

export const serviceField = (text?: string): PushField => (text ? { text, max: 40 } : null);
export const personField = (text?: string): PushField => (text ? { text, max: 20 } : null);

/** An item in `max` characters; the number at its end stays: "Bardzo dłu… ×2", "Aleksan… 5". */
function shortenItem(item: string, max: number): string {
  if (item.length <= max) return item;
  const count = / ×?\d+$/.exec(item)?.[0] ?? '';
  return shorten(item.slice(0, item.length - count.length), max - count.length) + count;
}

/** The list in `max` characters: as many items as fit, then "+N" for the rest. */
export function fitList({ items, label, separator = ', ' }: ListField, max: number): string {
  const start = label ? `${label}: ` : '';
  const all = start + items.join(separator);
  if (all.length <= max) return all;
  for (let shown = items.length - 1; shown > 0; shown -= 1) {
    const text = [...items.slice(0, shown), `+${items.length - shown}`].join(separator);
    if (start.length + text.length <= max) return start + text;
  }
  // Not even one whole item: a piece of the first one.
  const rest = items.length > 1 ? `${separator}+${items.length - 1}` : '';
  return start + shortenItem(items[0] ?? '', max - start.length - rest.length) + rest;
}

/**
 * The body of a push from its fields, the most important first, within PUSH_BODY_MAX. Too long:
 * names and services are shortened, then the lists share the room that is left. No field disappears.
 */
export function pushBody(fields: PushField[]): string {
  const present = fields.filter(
    (f): f is string | TextField | ListField =>
      !!f && (typeof f === 'string' || 'text' in f || f.items.length > 0),
  );
  const whole = present.map((f) =>
    typeof f === 'string' ? f : 'text' in f ? f.text : fitList(f, Infinity),
  );
  if (whole.join(SEPARATOR).length <= PUSH_BODY_MAX) return whole.join(SEPARATOR);

  const parts = present.map((f, i) =>
    typeof f === 'object' && 'text' in f ? shorten(f.text, f.max) : whole[i]!,
  );
  const lists = present
    .flatMap((f, i) => (typeof f === 'object' && 'items' in f ? [{ f, i }] : []))
    // The shorter list first: the room it does not need goes to the longer one.
    .sort((a, b) => whole[a.i]!.length - whole[b.i]!.length);
  let room = PUSH_BODY_MAX - SEPARATOR.length * (parts.length - 1);
  for (const [i, part] of parts.entries()) if (!lists.some((l) => l.i === i)) room -= part.length;
  for (const [n, { f, i }] of lists.entries()) {
    parts[i] = fitList(f, Math.floor(room / (lists.length - n)));
    room -= parts[i].length;
  }
  return shorten(parts.join(SEPARATOR), PUSH_BODY_MAX);
}

/** A title with a name in it: a long name is shortened, the words around it stay. */
export function pushTitle(words: (name: string) => string, name: string): string {
  return shorten(words(shorten(name, PUSH_TITLE_MAX - words('').length)), PUSH_TITLE_MAX);
}
