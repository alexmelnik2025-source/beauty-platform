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

export function isDrink(value: unknown): value is keyof typeof DRINK_ICON {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(DRINK_ICON, value);
}

/**
 * Task 80: the client's wishes in the visit card, one line each — "🤫 Woli ciszę",
 * "☕ Kawa", "✍️ <note>". Nothing answered → no lines. No React Native here (tested in Vitest).
 */
export function wishLines(wishes: Wishes | null | undefined, v: Dictionary['visit']): string[] {
  if (!wishes) return [];
  const lines: string[] = [];
  const { mood, drink, note } = wishes;
  if (typeof mood === 'string' && Object.prototype.hasOwnProperty.call(MOOD_ICON, mood)) {
    lines.push(`${MOOD_ICON[mood]} ${v.mood[mood]}`);
  }
  if (!hasVisibleText(wishes.drinkName) && isDrink(drink)) {
    lines.push(`${DRINK_ICON[drink]} ${v.drink[drink]}`);
  }
  // Pasted formatting marks alone should not create an empty note in the visit card.
  if (hasVisibleText(note)) {
    lines.push(`✍️ ${note}`);
  }
  return lines;
}
