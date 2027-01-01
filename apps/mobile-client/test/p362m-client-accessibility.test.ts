import { expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { choiceLabel, favoriteLabel, filterLabel } from '../src/screens/clientAccessibility';

it.each(LOCALES)(
  'reads languages, duration, availability and price after the name in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    const languages = `${t.salon.staffSpeaks}: ${t.spoken.uk}, ${t.spoken.en}`;
    expect(choiceLabel(' Ola ', ` ${languages}, 45 min `, ' 09:30 ', ' 99,50 zł ')).toBe(
      `Ola, ${languages}, 45 min, 09:30, 99,50 zł`,
    );
  },
);

it.each(LOCALES)(
  'keeps the complete salon name when the favorite action changes in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    const name = 'Łódź: Studio № 2, A & B';
    const padded = `\u00a0${name}\n`;
    expect(favoriteLabel(t, false, padded)).toBe(`${t.favorites.add}: ${name}`);
    expect(favoriteLabel(t, true, padded)).toBe(`${t.favorites.remove}: ${name}`);
  },
);

it.each(LOCALES)('announces the largest exact filter count in %s', (locale) => {
  const label = DICTIONARIES[locale].book.speaksFilter;
  expect(filterLabel(label, Number.MAX_SAFE_INTEGER)).toBe(`${label} (9007199254740991)`);
});
