import { expect, it } from 'vitest';
import type { Locale } from '../src/api';
import { formatDate, formatMoment, formatPrice, servicePriceText } from '../src/format';

it.each(['ALL', 'HUF'])('keeps hundredths in %s from zero to the largest refund', (currency) => {
  const price = (amount: number) => formatPrice(amount, currency, 'en', 'code').replace(/\s/g, '');
  expect(price(0)).toBe(currency + '0.00');
  expect(price(-1)).toBe('-' + currency + '0.01');
  expect(price(Number.MIN_SAFE_INTEGER)).toBe('-' + currency + '90,071,992,547,409.91');
  expect(price(-9_000_000_000_000_001)).toBe('-' + currency + '90,000,000,000,000.01');
});

it('uses the device language for an unknown locale but keeps PLN prices Polish', () => {
  const locale = 'xx' as Locale;
  const instant = '2027-01-01T00:15:00+01:00';
  const date = new Intl.DateTimeFormat(undefined, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(Date.UTC(2026, 11, 31));
  expect(formatDate(instant, 'UTC', locale)).toBe(date);
  expect(
    servicePriceText(
      { priceFromGrosze: 0, priceToGrosze: 500 },
      'PLN',
      locale,
      'od {price}',
    ).replace(/\s/g, ' '),
  ).toBe('od 0 zł');
});

it('crosses midnight into leap day west of the date line while UTC is still on the 28th', () => {
  const date = (iso: string) => formatDate(iso, 'Pacific/Kiritimati', 'en');
  expect(date('2028-02-28T09:59:59Z')).toBe('28 February 2028');
  expect(date('2028-02-28T10:00:00Z')).toBe('29 February 2028');
});

it.each([
  ['2026-10-03T15:29:00Z', '01:59'],
  ['2026-10-03T15:30:00Z', '02:30'],
  ['2026-04-04T14:59:00Z', '01:59'],
  ['2026-04-04T15:00:00Z', '01:30'],
])('applies the half-hour clock change on Lord Howe Island at %s', (instant, time) => {
  expect(formatMoment(instant, 'Australia/Lord_Howe', 'en')).toContain(time);
});
