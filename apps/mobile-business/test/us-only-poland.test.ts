import { afterEach, describe, expect, it } from 'vitest';
import { showFor } from '../src/american';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { offeredMethods, PAYMENT_METHODS } from '../src/payment';
import { importWords } from '../src/screens/importWords';

afterEach(() => showFor('Europe/Warsaw', 'pl'));

describe('BLIK is offered only in Poland', () => {
  it('a salon in Poland keeps every way to pay', () => {
    showFor('Europe/Warsaw', 'pl', 'PL');
    expect(offeredMethods(PAYMENT_METHODS)).toEqual([...PAYMENT_METHODS]);
  });
  it.each([
    ['America/Chicago', 'US'],
    ['America/Chicago', undefined],
    ['Europe/Berlin', 'DE'],
  ])('no BLIK in %s (%s), but one already used stays', (zone, country) => {
    showFor(zone, 'en', country);
    const all: string[] = PAYMENT_METHODS.filter((m) => m !== 'blik');
    expect(offeredMethods(PAYMENT_METHODS)).toEqual(all);
    expect(offeredMethods(PAYMENT_METHODS, null, 'blik')).toEqual([...PAYMENT_METHODS]);
  });
});

describe('labels without European or Polish law in the USA', () => {
  const labels = (locale: (typeof LOCALES)[number]) => {
    const t = DICTIONARIES[locale];
    return [
      t.clientPrivacy.title,
      t.clientPrivacy.anonymized,
      t.history.actions['customer.exported'],
      t.history.actions['customer.anonymized'],
    ];
  };
  it.each(LOCALES)('%s', (locale) => {
    for (const label of labels(locale)) expect(label).toMatch(/\(\p{Lu}+\)/u);
    const usual = labels(locale);
    showFor('America/Denver', locale, 'US');
    for (const [i, label] of labels(locale).entries()) {
      expect(label?.trim()).toBeTruthy();
      expect(label).not.toMatch(/[()]/);
      expect(label?.includes('{date}')).toBe(usual[i]?.includes('{date}'));
    }
    // The other American words of the same entry stay.
    if (locale === 'en') {
      expect(DICTIONARIES.en.clientPrivacy.title).toBe('Privacy');
      expect(DICTIONARIES.en.clientPrivacy.erased).toContain('Appointments');
      expect(importWords.en.hint).not.toContain('Base');
    }
    showFor('Europe/Warsaw', locale, 'PL');
    expect(labels(locale)).toEqual(usual);
  });
});
