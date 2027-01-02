/** Task 80: the client's wishes for a visit — shared icons for the cabinet and booking. */

export type VisitMood = 'chat' | 'quiet' | 'relax';
export type VisitDrink = 'coffee' | 'tea' | 'water' | 'none';
export type OfferedDrink = Exclude<VisitDrink, 'none'>;

export interface VisitWishes {
  mood: VisitMood | null;
  drinkId?: string | null;
  drinkName?: string;
  drinkPhotoUrl?: string | null;
  drink: VisitDrink | null;
  note: string | null;
}

export const MOODS: VisitMood[] = ['chat', 'quiet', 'relax'];
export const OFFERED_DRINKS: OfferedDrink[] = ['coffee', 'tea', 'water'];

export const MOOD_ICON: Record<VisitMood, string> = { chat: '😄', quiet: '🤫', relax: '😌' };
export const DRINK_ICON: Record<VisitDrink, string> = {
  coffee: '☕',
  tea: '🍵',
  water: '💧',
  none: '🙅',
};

export function hasWishes(w: VisitWishes | null | undefined): w is VisitWishes {
  return Boolean(w && (w.mood || w.drinkName || w.drink || w.note));
}

/** pl.wishes.drink, repeated so that the booking page does not load all the Polish texts. */
export const POLISH_DRINKS: Record<VisitDrink, string> = {
  coffee: 'Kawa',
  tea: 'Herbata',
  water: 'Woda',
  none: 'Nic do picia',
};

// Standard menu entries carry the Polish name alongside their type. A salon can
// rename one (e.g. Kawa to Espresso) without changing the type.
export function visitDrinkLabel(
  { drink, drinkName }: Pick<VisitWishes, 'drink' | 'drinkName'>,
  labels: Record<VisitDrink, string>,
) {
  return drink && (!drinkName || drinkName === POLISH_DRINKS[drink]) ? labels[drink] : drinkName;
}
