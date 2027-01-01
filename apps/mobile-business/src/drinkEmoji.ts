const icons: [RegExp, string][] = [
  [/cappu|kapucz|капуч|капучі|latte|латте|лате|milk|mleko|молок/i, '🥛'],
  [/coffee|kaw|коф|кав|espress|эспресс|еспрес|americano|американ|cacao|kakao|какао/i, '☕'],
  [/tea|herbat|чай/i, '🍵'],
  [/water|wod|вод/i, '💧'],
  [/juice|\bsok|сок|сік/i, '🧃'],
  [/beer|piw|пив/i, '🍺'],
  [/wine|win[oa]|вин/i, '🍷'],
];

/** A picture for a drink without a photo, guessed from its name. */
export function drinkEmoji(name: string): string {
  return icons.find(([pattern]) => pattern.test(name))?.[1] ?? '🥤';
}
