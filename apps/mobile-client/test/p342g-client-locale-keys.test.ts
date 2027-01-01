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
  lv: {
    'navigation.market': 'Market',
    'visits.minutes': 'min',
    'visit.price': 'Cena',
    'units.min': 'min',
    'spoken.hi': 'hindi',
  },
  et: {
    'navigation.market': 'Market',
    'visits.minutes': 'min',
    'book.phone': 'Telefon',
    'units.min': 'min',
    'spoken.hi': 'hindi',
  },
  cs: {
    'navigation.market': 'Market',
    'signIn.email': 'E-mail',
    'visits.profile': 'Profil',
    'visits.summarySince': 'od {date}',
    'visits.salonFilter': 'Salony',
    'visits.minutes': 'min',
    'visit.coupons': 'Moje kupony',
    'visit.couponUsed': 'Kupon',
    'visit.price': 'Cena',
    'visit.salon': 'Salon',
    'review.outOf': '{n} z 5',
    'bonuses.mine': 'Moje bonusy',
    'bonuses.coupons': 'Moje kupony',
    'book.progress': 'Krok {n} z {total}',
    'book.priceFrom': 'od {price}',
    'book.phone': 'Telefon',
    'book.email': 'E-mail',
    'shop.categoriesLabel': 'Kategorie',
    'shop.from': 'od {price}',
    'catalog.viewMap': 'Mapa',
    'voucherCheck.total': 'z {amount}',
    'voucherCheck.validUntil': 'do {date}',
    'units.min': 'min',
    'specialty.barber': 'Barber',
  },
  sk: {
    'navigation.market': 'Market',
    'signIn.email': 'E-mail',
    'visits.profile': 'Profil',
    'visits.summarySince': 'od {date}',
    'visits.minutes': 'min',
    'visit.price': 'Cena',
    'visit.cancelNo': 'Nie',
    'visit.moveNo': 'Nie',
    'review.outOf': '{n} z 5',
    'bonuses.mine': 'Moje bonusy',
    'book.progress': 'Krok {n} z {total}',
    'book.priceFrom': 'od {price}',
    'book.email': 'E-mail',
    'shop.from': 'od {price}',
    'catalog.viewMap': 'Mapa',
    'voucherCheck.total': 'z {amount}',
    'voucherCheck.validUntil': 'do {date}',
    'units.min': 'min',
    'specialty.barber': 'Barber',
  },
  nl: {
    'navigation.market': 'Market',
    'signIn.email': 'E-mail',
    'visits.minutes': 'min',
    'visit.salon': 'Salon',
    'bonuses.freeLabel': 'Gratis: {service}',
    'book.email': 'E-mail',
    'units.min': 'min',
    'spoken.hi': 'Hindi',
  },
  ro: {
    'navigation.market': 'Market',
    'signIn.email': 'E-mail',
    'visits.profile': 'Profil',
    'visits.minutes': 'min',
    'visit.salon': 'Salon',
    'book.phone': 'Telefon',
    'book.email': 'E-mail',
    'units.min': 'min',
    'spoken.hi': 'hindi',
  },
  bg: {
    'navigation.market': 'Market',
  },
  hr: {
    'navigation.market': 'Market',
    'signIn.email': 'E-mail',
    'visits.profile': 'Profil',
    'visits.summarySince': 'od {date}',
    'visits.minutes': 'min',
    'visit.couponUsed': 'Kupon',
    'visit.salon': 'Salon',
    'book.and': 'i',
    'book.priceFrom': 'od {price}',
    'book.phone': 'Telefon',
    'book.email': 'E-mail',
    'shop.from': 'od {price}',
    'voucherCheck.validUntil': 'do {date}',
    'units.min': 'min',
    'spoken.bn': 'bengalski',
    'spoken.fr': 'francuski',
    'spoken.pt': 'portugalski',
    'specialty.barber': 'Barber',
  },
  sl: {
    'navigation.market': 'Market',
    'visits.profile': 'Profil',
    'visits.summarySince': 'od {date}',
    'visits.minutes': 'min',
    'visit.couponUsed': 'Kupon',
    'visit.price': 'Cena',
    'visit.salon': 'Salon',
    'review.rating': 'Ocena',
    'book.priceFrom': 'od {price}',
    'book.phone': 'Telefon',
    'shop.from': 'od {price}',
    'voucherCheck.validUntil': 'Do {date}',
    'units.min': 'min',
  },
  da: {
    'navigation.market': 'Market',
    'signIn.email': 'E-mail',
    'visits.profile': 'Profil',
    'visit.couponUsed': 'Kupon',
    'visit.discount': 'Rabat',
    'visit.salon': 'Salon',
    'bonuses.freeLabel': 'Gratis: {service}',
    'book.phone': 'Telefon',
    'book.email': 'E-mail',
    'spoken.hi': 'hindi',
    'specialty.barber': 'Barber',
    'specialty.cosmetologist': 'Kosmetolog',
  },
  sv: {
    'navigation.market': 'Market',
    'visits.profile': 'Profil',
    'visits.minutes': 'min',
    'bonuses.freeLabel': 'Gratis: {service}',
    'book.phone': 'Telefon',
    'catalog.viewList': 'Lista',
    'units.min': 'min',
    'spoken.hi': 'hindi',
  },
  fi: {
    'navigation.market': 'Market',
    'visits.past': 'Historia',
    'visits.minutes': 'min',
    'bonuses.history': 'Historia',
    'catalog.viewList': 'Lista',
    'units.min': 'min',
    'spoken.hi': 'hindi',
  },
  el: {
    'navigation.market': 'Market',
  },
  hu: {
    'navigation.market': 'Market',
    'signIn.email': 'E-mail',
    'visits.profile': 'Profil',
    'visit.couponUsed': 'Kupon',
    'book.phone': 'Telefon',
    'book.email': 'E-mail',
    'catalog.viewList': 'Lista',
    'spoken.hi': 'hindi',
  },
};

// Lithuanian has ą and ę of its own.
const POLISH_LETTERS = /[ąćęłńśźż]/iu;
const NOT_LITHUANIAN_LETTERS = /[ćłńśźż]/iu;
const NOT_CROATIAN_LETTERS = /[ąęłńśźż]/iu;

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
          .not.toMatch(
            locale === 'lt'
              ? NOT_LITHUANIAN_LETTERS
              : locale === 'hr'
                ? NOT_CROATIAN_LETTERS
                : POLISH_LETTERS,
          );
        if (value.trim().toLowerCase() === base.get(key)?.trim().toLowerCase()) {
          expect.soft(sharedLabels[locale]?.[key], key).toBe(value);
        }
      }
    });
  }
});
