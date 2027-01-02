import { describe, expect, it } from 'vitest';
import type { Locale } from '../src/api';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { basketWords } from '../src/locales/basketWords';
import { dayCount } from '../src/locales/dayCount';
import { shippingSummary } from '../src/locales/shippingSummary';

const counts = ['0', '1', '2', '5', '21', '112'] as const;
const forms = {
  pl: ['dni', 'dzień', 'dni', 'dni', 'dni', 'dni'],
  en: ['days', 'day', 'days', 'days', 'days', 'days'],
  uk: ['днів', 'день', 'дні', 'днів', 'день', 'днів'],
  ru: ['дней', 'день', 'дня', 'дней', 'день', 'дней'],
  tr: ['gün', 'gün', 'gün', 'gün', 'gün', 'gün'],
  sq: ['ditë', 'ditë', 'ditë', 'ditë', 'ditë', 'ditë'],
  lt: ['dienų', 'dieną', 'dienas', 'dienas', 'dieną', 'dienų'],
  de: ['Tage', 'Tag', 'Tage', 'Tage', 'Tage', 'Tage'],
  fr: ['jour', 'jour', 'jours', 'jours', 'jours', 'jours'],
  es: ['días', 'día', 'días', 'días', 'días', 'días'],
  it: ['giorni', 'giorno', 'giorni', 'giorni', 'giorni', 'giorni'],
  pt: ['dias', 'dia', 'dias', 'dias', 'dias', 'dias'],
} as const satisfies Partial<Record<Locale, readonly string[]>>;

describe.each(LOCALES)('basket and delivery messages in %s', (locale) => {
  const { priceChanged, ...alerts } = basketWords[locale];
  const { details, total } = shippingSummary[locale];

  it('renders the old and new prices once in order and only the final price in the total', () => {
    const values = { before: '21 zł', now: '0 zł', price: '112 zł' };
    expect(fill(priceChanged, values).match(/\d+ zł|[{}]/g)).toEqual([values.before, values.now]);
    expect(fill(total, values).match(/\d+ zł|[{}]/g)).toEqual([values.price]);
  });

  it('keeps standalone labels distinct and free of placeholders', () => {
    const labels = [details, ...Object.values(alerts)].map((text) => text.trim());
    expect(new Set(labels).size).toBe(4);
    for (const label of labels) expect(label).toMatch(/^[^{}]+$/);
  });

  it('clears only explicitly empty price fields', () => {
    expect(fill(priceChanged, { before: '' })).toBe(priceChanged.replace('{before}', ''));
    expect(fill(priceChanged, { now: '' })).toBe(priceChanged.replace('{now}', ''));
    expect(fill(total, { price: '' })).toBe(total.replace('{price}', ''));
    expect(fill(total, {})).toBe(total);
  });
});

describe.each(Object.keys(forms) as (keyof typeof forms)[])(
  'days of the bonuses in %s',
  (locale) => {
    it('renders the correct unit for each bonus validity period', () => {
      const message = DICTIONARIES[locale].bonuses.validity;
      counts.forEach((days, index) => {
        expect(fill(message, { days })).toContain(`${days} ${forms[locale][index]}`);
      });
    });

    it('distinguishes an empty day count from a missing field alongside a price', () => {
      const unit = forms[locale][0];
      const message = dayCount(locale, '{days} · {price}', { other: unit });
      expect(fill(message, { days: '', price: '0 zł' })).toBe(` ${unit} · 0 zł`);
      expect(fill(message, { price: '0 zł' })).toBe(`{days} ${unit} · 0 zł`);
    });
  },
);
