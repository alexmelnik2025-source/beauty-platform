import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { pl } from '../src/locales/pl';

function messages(dictionary: object, prefix = '', result = new Map<string, string>()) {
  for (const [key, value] of Object.entries(dictionary)) {
    const path = prefix + key;
    if (typeof value === 'string') result.set(path, value);
    else messages(value, path + '.', result);
  }
  return result;
}

const base = messages(pl);
const slots = (text: string) => text.match(/\{\w+\}/g)?.sort() ?? [];

// These labels have the same spelling in both languages.
const sharedLabels: Partial<Record<(typeof LOCALES)[number], Record<string, string>>> = {
  uk: { 'signIn.email': 'E-mail' },
  en: {
    'navigation.market': 'Market',
    'visits.minutes': 'min',
    'visit.salon': 'Salon',
    'units.min': 'min',
    'specialty.barber': 'Barber',
    'spoken.hi': 'Hindi',
  },
  tr: {
    'navigation.market': 'Market',
    'visits.profile': 'Profil',
    'visit.couponUsed': 'Kupon',
    'visit.salon': 'Salon',
    'book.phone': 'Telefon',
  },
  sq: {
    'visits.minutes': 'min',
    'visit.couponUsed': 'Kupon',
    'catalog.viewList': 'Lista',
    'units.min': 'min',
  },
  lt: { 'navigation.market': 'Market', 'spoken.hi': 'hindi' },
  de: {
    'navigation.market': 'Market',
    'signIn.email': 'E-Mail',
    'visits.profile': 'Profil',
    'visit.salon': 'Salon',
    'bonuses.freeLabel': 'Gratis: {service}',
    'book.phone': 'Telefon',
    'book.email': 'E-Mail',
    'spoken.hi': 'Hindi',
  },
  fr: {
    'navigation.market': 'Market',
    'signIn.email': 'E-mail',
    'visits.profile': 'Profil',
    'visits.minutes': 'min',
    'visit.salon': 'Salon',
    'book.email': 'E-mail',
    'units.min': 'min',
    'spoken.hi': 'hindi',
  },
  es: {
    'navigation.market': 'Market',
    'visits.minutes': 'min',
    'bonuses.freeLabel': 'Gratis: {service}',
    'catalog.viewMap': 'Mapa',
    'catalog.viewList': 'Lista',
    'units.min': 'min',
    'spoken.hi': 'hindi',
  },
  it: {
    'navigation.market': 'Market',
    'signIn.email': 'E-mail',
    'visits.minutes': 'min',
    'bonuses.freeLabel': 'Gratis: {service}',
    'book.email': 'E-mail',
    'units.min': 'min',
    'spoken.hi': 'hindi',
  },
  pt: {
    'navigation.market': 'Market',
    'signIn.email': 'E-mail',
    'visits.minutes': 'min',
    'book.email': 'E-mail',
    'catalog.viewMap': 'Mapa',
    'catalog.viewList': 'Lista',
    'units.min': 'min',
    'spoken.hi': 'hindi',
  },
};

// Lithuanian has ą and ę of its own.
const POLISH_LETTERS = /[ąćęłńśźż]/iu;
const NOT_LITHUANIAN_LETTERS = /[ćłńśźż]/iu;

describe.each(LOCALES)('client dictionary %s', (locale) => {
  const translations = messages(DICTIONARIES[locale]);
  it('includes every Polish key with matching placeholders', () => {
    for (const [key, original] of base) {
      const value = translations.get(key);
      expect.soft(value, key).toBeDefined();
      if (value !== undefined) expect.soft(slots(value), key).toEqual(slots(original));
    }
  });
  it('has no blank messages', () => {
    for (const [key, value] of translations) expect.soft(value.trim(), key).not.toBe('');
  });
  it('uses the correct language for day counts', () => {
    for (const [key, value] of translations) {
      if (key.endsWith('.locale')) expect.soft(value, key).toBe(locale);
    }
  });
  if (locale !== 'pl') {
    it('does not repeat Polish copy or leave Polish letters in translations', () => {
      for (const [key, value] of translations) {
        expect
          .soft(value, key)
          .not.toMatch(locale === 'lt' ? NOT_LITHUANIAN_LETTERS : POLISH_LETTERS);
        if (value.trim().toLowerCase() === base.get(key)?.trim().toLowerCase()) {
          expect.soft(sharedLabels[locale]?.[key], key).toBe(value);
        }
      }
    });
  }
});
