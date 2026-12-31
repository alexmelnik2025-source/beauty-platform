import type { AppointmentDetail } from './api';
import type { Dictionary } from './i18n';

type Wishes = AppointmentDetail['wishes'];

export const MOOD_ICON = { chat: '😄', quiet: '🤫', relax: '😌' } as const;
export const DRINK_ICON = { coffee: '☕', tea: '🍵', water: '💧', none: '🙅' } as const;
/** Task 320: what a salon may have to drink — the server allows only these. */
export const OFFERED_DRINKS = ['coffee', 'tea', 'water'] as const;
export type OfferedDrink = (typeof OFFERED_DRINKS)[number];

export function hasVisibleText(value: unknown): value is string {
  return typeof value === 'string' && /[^\s\p{Default_Ignorable_Code_Point}]/u.test(value);
}

/** Normalize only enum fields, never a salon's menu name or a client's note. */
function wishCode<T extends string>(value: unknown, icons: Record<T, string>): T | undefined {
  if (typeof value !== 'string') return undefined;
  const code = value.toLowerCase();
  return Object.prototype.hasOwnProperty.call(icons, code) ? (code as T) : undefined;
}

export function drinkCode(value: unknown) {
  return wishCode(value, DRINK_ICON);
}

/**
 * Task 80: the client's wishes in the visit card, one line each — "🤫 Woli ciszę",
 * "☕ Kawa", "✍️ <note>". Nothing answered → no lines. No React Native here (tested in Vitest).
 */
export function wishLines(wishes: Wishes | null | undefined, v: Dictionary['visit']): string[] {
  if (!wishes) return [];
  const lines: string[] = [];
  const { note } = wishes;
  const mood = wishCode(wishes.mood, MOOD_ICON);
  const drink = drinkCode(wishes.drink);
  if (mood) {
    lines.push(`${MOOD_ICON[mood]} ${v.mood[mood]}`);
  }
  if (!hasVisibleText(wishes.drinkName) && drink) {
    lines.push(`${DRINK_ICON[drink]} ${v.drink[drink]}`);
  }
  // Pasted formatting marks alone should not create an empty note in the visit card.
  if (hasVisibleText(note)) {
    lines.push(`✍️ ${note}`);
  }
  return lines;
}
