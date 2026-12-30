import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import type { DayNet, Locale } from '../src/api';
import { dayMoney } from '../src/daySummary';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { DayNetSummary } from '../src/screens/DayNetSummary';
import { dayNetWords, percentOf } from '../src/screens/dayNetWords';
import { dayMoneyWords } from '../src/screens/dayMoneyWords';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-safe-area-context', () => ({}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: 'section',
  Pressable: jest.requireActual<typeof import('react-native')>('react-native-web').Pressable,
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const empty = {
  grossGrosze: 0,
  vatGrosze: null,
  withoutVatGrosze: null,
  commissionPercent: null,
  commissionGrosze: 0,
  netGrosze: 0,
  vatPercent: null,
  commissionBase: 'gross',
  monthTopUpGrosze: 0,
  purchaseCostGrosze: 0,
  lines: [],
} satisfies DayNet['services'];
const day: DayNet = {
  date: '2026-12-29',
  currency: 'PLN',
  vatConfigured: true,
  vatPayer: false,
  netGrosze: 0,
  revenueGrosze: 0,
  payments: [],
  vatGrosze: null,
  commissionGrosze: 0,
  monthTopUpGrosze: 0,
  purchaseCostGrosze: 0,
  productsWithoutCost: 0,
  services: empty,
  products: empty,
  tipsGrosze: 0,
  vouchersSoldGrosze: 0,
  deliveryFeesGrosze: 0,
};
function render(net: unknown, locale: Locale = 'en') {
  return renderToStaticMarkup(
    createElement(DayNetSummary, {
      net: net as DayNet,
      locale,
      t: DICTIONARIES[locale],
      money: (n) => n.toLocaleString('ru-RU') + '\u00a0PLN',
    }),
  );
}
it('keeps a day without visits separate from a shop-only day', () => {
  expect(dayMoney([])).toMatchObject({ visits: 0, payout: 0, total: 0, share: 0 });
  expect(dayMoney([], 1234)).toMatchObject({ visits: 0, payout: 0, total: 1234, share: 1234 });
  expect(render(day)).toContain('0 PLN');
});
it('keeps signed reversals and losses readable when long amounts wrap on narrow screens', () => {
  const html = render({
    ...day,
    commissionGrosze: -25,
    products: { ...empty, netGrosze: -1234567 },
    payments: [{ method: 'card', amountGrosze: -1234567 }],
  });
  expect(html).toContain('+\u00a025 PLN');
  expect(html).toContain('−\u00a01\u00a0\u200b234\u00a0\u200b567 PLN');
  expect(html).toContain('aria-label="-1\u00a0234\u00a0567\u00a0PLN"');
});
it('keeps known amounts when payment or category details are missing', () => {
  const html = render({
    ...day,
    payments: null,
    services: null,
    products: { ...empty, netGrosze: 732 },
  });
  expect(html).toContain('732 PLN');
  expect(html).toContain('—');
});
it('does not send missing deductions to the money formatter or invent zeroes', () => {
  const html = render({
    ...day,
    commissionGrosze: null,
    purchaseCostGrosze: undefined,
    vatGrosze: undefined,
    monthTopUpGrosze: undefined,
  });
  expect(html).toContain('—');
  expect(html).not.toMatch(/NaN|undefined/);
});
it.each(LOCALES)('localizes payment and rate labels in %s even with incomplete data', (locale) => {
  const t = DICTIONARIES[locale];
  for (const words of [dayNetWords, dayMoneyWords]) {
    expect(Object.keys(words[locale]).sort()).toEqual(Object.keys(words.en).sort());
    for (const value of Object.values(words[locale])) expect(value.trim()).toBeTruthy();
  }
  expect(
    render({ ...day, payments: [{ method: 'transfer', amountGrosze: 42 }] }, locale),
  ).toContain(t.visit.paymentMethods.transfer);
  expect(render({ ...day, payments: [{ method: 'future', amountGrosze: 42 }] }, locale)).toContain(
    t.reports.paymentsUnknown,
  );
  expect(percentOf(undefined, 'net', locale)).toBeNull();
});
