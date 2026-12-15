import { expect, it } from '@jest/globals';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { catalogFilters } from '../src/locales/catalogFilters';
import { shippingSummary } from '../src/locales/shippingSummary';

const placeholders = (text: string) => (text.match(/\{[^{}]+\}/g) ?? []).sort();

it.each(LOCALES)('has complete catalog and shipping messages for %s', (locale) => {
  for (const messages of [catalogFilters, shippingSummary]) {
    const translated: Record<string, string> = messages[locale];
    expect(Object.keys(translated).sort()).toEqual(Object.keys(messages.pl).sort());
    for (const [key, polish] of Object.entries(messages.pl)) {
      expect(translated[key]).toMatch(/\S/);
      expect(placeholders(translated[key]!)).toEqual(placeholders(polish));
    }
  }
});

it.each(LOCALES)('keeps the day placeholder in every bonus message form for %s', (locale) => {
  for (const key of ['extraWithin', 'validity'] as const) {
    const message = DICTIONARIES[locale].bonuses[key];
    expect(message.locale).toBe(locale);
    for (const form of ['one', 'few', 'other'] as const) {
      expect(placeholders(message[form])).toEqual(['{days}']);
    }
  }
});

it.each<[number, string, string, string]>([
  [1, 'dzień', 'день', 'день'],
  [2, 'dni', 'дні', 'дня'],
  [3, 'dni', 'дні', 'дня'],
  [4, 'dni', 'дні', 'дня'],
  [5, 'dni', 'днів', 'дней'],
  [12, 'dni', 'днів', 'дней'],
  [21, 'dni', 'день', 'день'],
  [22, 'dni', 'дні', 'дня'],
])('formats the validity period for %i days', (count, pl, uk, ru) => {
  const values = { days: String(count) };
  expect(fill(DICTIONARIES.pl.bonuses.validity, values)).toBe(`punkty ważne ${count} ${pl}`);
  expect(fill(DICTIONARIES.uk.bonuses.validity, values)).toBe(`бали діють ${count} ${uk}`);
  expect(fill(DICTIONARIES.ru.bonuses.validity, values)).toBe(`баллы действуют ${count} ${ru}`);
});
