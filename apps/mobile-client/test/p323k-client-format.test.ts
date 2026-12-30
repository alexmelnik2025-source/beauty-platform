import { describe, expect, it } from 'vitest';
import { formatDate, formatMoment, formatPrice } from '../src/format';

describe.each([
  ['pl', '29 lutego', '1 marca', '0,00 €', '90 071 992 547 409,91 €'],
  ['en', '29 February', '1 March', '€0.00', '€90,071,992,547,409.91'],
  ['uk', '29 лютого', '1 березня', '0,00 EUR', '90 071 992 547 409,91 EUR'],
  ['ru', '29 февраля', '1 марта', '0,00 €', '90 071 992 547 409,91 €'],
] as const)('client formats in %s', (locale, leapDay, march, zero, maximum) => {
  it('changes the date exactly at salon midnight in UTC+05:45', () => {
    const zone = 'Asia/Kathmandu';
    const before = '2028-02-29T18:14:59.999Z';
    const midnight = '2028-02-29T18:15:00Z';
    expect(formatDate(before, zone, locale)).toContain(`${leapDay} 2028`);
    expect(formatMoment(before, zone, locale)).toContain('23:59');
    expect(formatDate(midnight, zone, locale)).toContain(`${march} 2028`);
    const label = formatMoment(midnight, zone, locale);
    expect(label).toContain(march);
    expect(label).toContain('00:00');
    expect(formatMoment('2028-03-01T00:00:00+05:45', zone, locale)).toBe(label);
    expect(formatMoment(midnight, 'America/New_York', locale)).toContain(leapDay);
  });

  it('keeps the last cent of a large euro price', () => {
    expect(formatPrice(Number.MAX_SAFE_INTEGER, 'EUR', locale).replace(/\s/g, ' ')).toBe(maximum);
  });

  it('shows zero without a minus sign even when a refund rounds to zero', () => {
    for (const amount of [0, -0]) {
      expect(formatPrice(amount, 'EUR', locale).replace(/\s/g, ' ')).toBe(zero);
      expect(formatPrice(amount, 'PLN', locale).replace(/\s/g, ' ')).toBe('0 zł');
    }
  });

  it('does not display a price whose hundredths cannot be trusted', () => {
    expect(formatPrice(Number.MAX_SAFE_INTEGER + 1, 'EUR', locale)).toBe('—');
    expect(formatPrice(Number.MIN_SAFE_INTEGER - 1, 'PLN', locale)).toBe('—');
  });
});
