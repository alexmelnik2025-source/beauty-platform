import { describe, expect, it } from 'vitest';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';

const languages = [
  'pl',
  'en',
  'uk',
  'ru',
  'sq',
  'tr',
  'lt',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'lv',
  'et',
  'cs',
  'sk',
  'nl',
  'ro',
  'bg',
  'hr',
  'sl',
  'da',
  'sv',
  'fi',
  'el',
  'hu',
] as const;

// Give each Polish placeholder a distinct value so translations can reorder them
// while still rendering each value the same number of times.
function renderedParameters(reference: object, translation: object, prefix = '') {
  expect(Object.keys(translation).sort(), prefix).toEqual(Object.keys(reference).sort());
  for (const [key, source] of Object.entries(reference)) {
    const path = prefix ? `${prefix}.${key}` : key;
    const target: unknown = Reflect.get(translation, key);
    if (typeof source !== 'string') {
      expect(target, path).toBeTypeOf('object');
      renderedParameters(source, target as object, path);
      continue;
    }
    expect(target, path).toBeTypeOf('string');
    const names = Array.from(source.matchAll(/\{(\w+)\}/g), ([, name]) => name!);
    const markers = names.map((name) => `⟦${name}⟧`);
    const values = Object.fromEntries(names.map((name) => [name, `⟦${name}⟧`]));
    const rendered = fill(target as string, values);
    expect(rendered.trim(), path).not.toBe('');
    expect(rendered, path).not.toMatch(/[{}]/);
    expect((rendered.match(/⟦\w+⟧/g) ?? []).sort(), path).toEqual(markers.sort());
  }
}

describe('client languages', () => {
  it('offers every dictionary', () => {
    expect([...LOCALES].sort()).toEqual([...languages].sort());
  });

  it.each(languages)('%s renders the Polish keys and all their values', (locale) => {
    renderedParameters(DICTIONARIES.pl, DICTIONARIES[locale]);
  });

  it.each(['sq', 'tr'] as const)(
    'uses the %s visits tab name in booking instructions',
    (locale) => {
      const { visits, waitlist, shop } = DICTIONARIES[locale];
      for (const message of [waitlist.signInFirst, waitlist.tooMany, shop.reserved]) {
        expect(message).toContain(visits.title);
      }
    },
  );
});

describe('days for a return visit and point validity', () => {
  it.each([
    [0, 'dni', 'dni', 'днів', 'дней'],
    [1, 'dnia', 'dzień', 'день', 'день'],
    [2, 'dni', 'dni', 'дні', 'дня'],
    [5, 'dni', 'dni', 'днів', 'дней'],
    [11, 'dni', 'dni', 'днів', 'дней'],
    [12, 'dni', 'dni', 'днів', 'дней'],
    [14, 'dni', 'dni', 'днів', 'дней'],
    [21, 'dni', 'dni', 'день', 'день'],
    [22, 'dni', 'dni', 'дні', 'дня'],
    [111, 'dni', 'dni', 'днів', 'дней'],
  ] as const)('uses the correct case and number for %i days', (n, plReturn, plValid, uk, ru) => {
    const days = String(n);
    const bonuses = DICTIONARIES.pl.bonuses;
    expect(fill(bonuses.extraWithin, { days })).toBe(`gdy wracasz w ciągu ${n} ${plReturn}`);
    expect(fill(bonuses.validity, { days })).toBe(`punkty ważne ${n} ${plValid}`);
    for (const [locale, unit] of [
      ['uk', uk],
      ['ru', ru],
    ] as const) {
      const { extraWithin, validity } = DICTIONARIES[locale].bonuses;
      for (const message of [extraWithin, validity]) {
        expect(fill(message, { days }).endsWith(`${n} ${unit}`)).toBe(true);
      }
    }
  });

  it.each([
    ['en', 'within 1 day', 'within 2 days'],
    ['sq', 'brenda 1 dite', 'brenda 2 ditësh'],
    ['tr', '1 gün içinde', '2 gün içinde'],
  ] as const)('renders the return period in %s', (locale, singular, plural) => {
    const { extraWithin } = DICTIONARIES[locale].bonuses;
    expect(fill(extraWithin, { days: '1' })).toContain(singular);
    expect(fill(extraWithin, { days: '2' })).toContain(plural);
  });
});
