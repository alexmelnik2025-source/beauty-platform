import { expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { pluralForm } from '../src/plural';
import { staffLanguageCodes } from '../src/staffLanguageCodes';
import { choiceLabel, favoriteLabel, filterLabel } from '../src/screens/clientAccessibility';

it.each(LOCALES)('handles signs, hundreds and teen boundaries in %s', (locale) => {
  const counts = [0, 1, 104, 105, 111, 114, 121, 122];
  const eastern = ['many', 'one', 'few', 'many', 'many', 'many', 'one', 'few'];
  const forms = {
    pl: ['many', 'one', 'few', 'many', 'many', 'many', 'many', 'few'],
    uk: eastern,
    ru: eastern,
    en: ['other', 'one', 'other', 'other', 'other', 'other', 'other', 'other'],
    fr: ['one', 'one', 'other', 'other', 'other', 'other', 'other', 'other'],
    lt: ['other', 'one', 'few', 'few', 'other', 'other', 'one', 'few'],
    hr: ['other', 'one', 'few', 'other', 'other', 'other', 'one', 'few'],
    sl: ['other', 'one', 'few', 'other', 'other', 'other', 'other', 'other'],
    ro: ['few', 'one', 'few', 'few', 'few', 'few', 'other', 'other'],
    lv: ['other', 'one', 'other', 'other', 'other', 'other', 'one', 'other'],
  };
  const expected = locale in forms ? forms[locale as keyof typeof forms] : forms.en;
  for (const sign of [-1, 1]) {
    expect(counts.map((n) => pluralForm(locale, sign * n))).toEqual(expected);
  }
  for (const n of [1.5, -2.1, NaN, Infinity, -Infinity])
    expect(pluralForm(locale, n)).toBe(
      ['lt', 'cs', 'sk'].includes(locale)
        ? 'many'
        : ['ro', 'sl'].includes(locale)
          ? 'few'
          : ['fr', 'da'].includes(locale) && Math.abs(n) < 2
            ? 'one'
            : 'other',
    );
});

it.each(LOCALES)('reads only supported staff languages once in %s', (locale) => {
  const t = DICTIONARIES[locale];
  expect(staffLanguageCodes(undefined, t)).toBeNull();
  expect(staffLanguageCodes([], t)).toBeNull();
  const languages = JSON.parse('[null,"en","uk","","xx","be","uk"]');
  expect(staffLanguageCodes(languages, t)).toEqual({
    text: 'UA BY EN',
    label: `${t.salon.staffSpeaks}: ${t.spoken.uk}, ${t.spoken.be}, ${t.spoken.en}`,
  });
});

it.each(LOCALES)('omits empty booking details in %s', (locale) => {
  const t = DICTIONARIES[locale];
  expect(favoriteLabel(t, true, ' \t')).toBe(t.favorites.remove);
  expect(favoriteLabel(t, false, ' Studio ')).toBe(`${t.favorites.add}: Studio`);
  expect(choiceLabel(' ', undefined, '\n', '')).toBe('');
  expect(choiceLabel('  ', t.spoken.uk, ' ', ' 0 zł ')).toBe(`${t.spoken.uk}, 0 zł`);
});

it.each(LOCALES)('announces only positive whole filter counts in %s', (locale) => {
  const label = DICTIONARIES[locale].book.speaksFilter;
  expect(filterLabel(label, 1)).toBe(`${label} (1)`);
  for (const n of [0, -1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1])
    expect(filterLabel(label, n)).toBe(label);
});
