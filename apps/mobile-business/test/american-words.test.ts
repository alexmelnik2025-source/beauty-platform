import { afterEach, describe, expect, it } from 'vitest';
import { showFor } from '../src/american';
import { gridEditCancelled } from '../src/calendarGridWords';
import { addressWords, DICTIONARIES, LOCALES } from '../src/i18n';
import { en } from '../src/locales/en';
import { enUS } from '../src/locales/enUS';
import { es } from '../src/locales/es';
import { esUS } from '../src/locales/esUS';
import { loyaltyWords } from '../src/loyaltyWords';
import { pickupLabel, pickupWords } from '../src/pickupWords';
import { counterSaleWords } from '../src/screens/counterSaleWords';
import { reportLabels } from '../src/screens/reportLabels';
import { reportPeriodWords } from '../src/screens/reportPeriodWords';
import { orderWords } from '../src/voucherOrders';

const NEW_YORK = 'America/New_York';
const open = (zone: string, locale: 'en' | 'es' | 'pl' = 'en') => showFor(zone, locale);

function leaves(words: unknown, path = ''): [string, string][] {
  if (typeof words === 'string') return [[path, words]];
  return Object.entries(words as object).flatMap(([key, word]) =>
    leaves(word, path ? `${path}/${key}` : key),
  );
}

afterEach(() => open('Europe/Warsaw', 'pl'));

describe('American words', () => {
  it('leave English and Spanish as they are outside the USA', () => {
    for (const zone of ['Europe/Warsaw', 'Europe/London', 'America/Toronto', 'Europe/Madrid']) {
      open(zone);
      expect(DICTIONARIES.en.visit).toBe(en.visit);
      expect(DICTIONARIES.es.visit).toBe(es.visit);
      expect(counterSaleWords.en.street).toBe('From the street');
      expect(reportPeriodWords.en.wholeYear).toBe('Whole year: 1 January – 31 December');
      expect(orderWords.es.item).toBe('Tarjeta regalo');
    }
  });

  it('are read while a salon in the USA is open', () => {
    open(NEW_YORK);
    const t = DICTIONARIES.en;
    expect(t.salon.postalCode).toBe('ZIP code');
    expect(t.vouchers.title).toBe('Gift cards');
    expect(t.day.tillClose).toBe('Close out the register');
    expect(t.visit.markNoShow).toBe('No-show');
    expect(t.waitlist.title).toBe('Waitlist');
    expect(loyaltyWords.en.zero).toBe('No rewards');
    expect(counterSaleWords.en.street).toBe('Walk-in');
    expect(reportLabels.en.inventory).toBe('Inventory count');
    expect(reportPeriodWords.en.wholeYear).toBe('Whole year: January 1 – December 31');
    expect(DICTIONARIES.es.salon.postalCode).toBe('Código postal (ZIP)');
    expect(DICTIONARIES.es.vouchers.title).toBe('Tarjetas de regalo');
  });

  it('stay one object, so that screens do not start over', () => {
    open(NEW_YORK);
    expect(DICTIONARIES.en).toBe(DICTIONARIES.en);
  });

  it('do not touch the other languages, except the name of a European law', () => {
    const before = LOCALES.map((locale) => DICTIONARIES[locale]);
    open(NEW_YORK);
    LOCALES.forEach((locale, i) => {
      if (locale === 'en' || locale === 'es') return;
      // Without "(RODO)" in these two: test/us-only-poland.test.ts.
      const { clientPrivacy, history } = before[i]!;
      expect({ ...DICTIONARIES[locale], clientPrivacy, history }).toEqual(before[i]);
    });
  });

  it('let the helpers find the language by its words', () => {
    open(NEW_YORK);
    expect(pickupLabel(DICTIONARIES.en)).toBe(pickupWords.en.label);
    expect(gridEditCancelled(DICTIONARIES.en)).toMatch(/^Change canceled/);
  });

  it.each([
    ['en', en, enUS],
    ['es', es, esUS],
  ] as const)('%s: known keys, the same marks, really different', (_, usual, own) => {
    const known = new Map(leaves(usual));
    const marks = (text = '') => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const [path, word] of leaves(own)) {
      expect(known.has(path), path).toBe(true);
      expect(marks(word), path).toEqual(marks(known.get(path)));
      expect(word, path).not.toBe(known.get(path));
    }
  });

  it('English has no British spelling or till left, except in tax and legal lines', () => {
    open(NEW_YORK);
    const british =
      /cancelled|cancelling|voucher|\btill\b(?! \{)|catalogue|programme|favourite|colour|synchronis|waiting list|postal code|\bpcs\b|stocktake/i;
    const left = leaves(DICTIONARIES.en)
      .filter(([, word]) => british.test(word) && !/VAT|GDPR/.test(word))
      .map(([path]) => path);
    expect(left).toEqual(['newSalon/badPostalCodePl']);
  });

  it('name the ZIP code of a salon that is only being set up', () => {
    open('Europe/Warsaw');
    expect(addressWords('en', 'US').postalCode).toBe('ZIP code');
    expect(addressWords('en', 'PL').postalCode).toBe('Postal code');
    expect(addressWords('de', 'US').postalCode).toBe(DICTIONARIES.de.salon.postalCode);
  });
});
