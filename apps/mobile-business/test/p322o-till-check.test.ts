import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { SalonReport, TillCheck, TillClose } from '../src/api';
import { formatPrice } from '../src/day';
import { pl } from '../src/locales/pl';
import { TillCheckSection } from '../src/screens/TillCheckSection';
import { tillOf } from '../src/till';
import { parseTerminalAmount, parseTillAmount, tillWarnings } from '../src/tillCheck';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/ui', () => ({ colors: { muted: 'grey' } }));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const date = '2026-12-28';
const side = { countedGrosze: 0, expectedGrosze: 0, differenceGrosze: 0, warning: true };
const check: TillCheck = {
  date,
  currency: 'PLN',
  thresholdGrosze: 0,
  cash: side,
  card: side,
  week: {
    from: date,
    to: date,
    countedDays: 1,
    warningDays: 0,
    cashDifferenceGrosze: 0,
    cardDifferenceGrosze: 0,
  },
};
const money = (n: number) => formatPrice(n, 'PLN', 'pl');
function render(data: TillCheck) {
  return renderToStaticMarkup(
    createElement(TillCheckSection, { check: data, t: pl, locale: 'pl' }),
  );
}

it('keeps zero at a zero threshold and shows both signs for large differences', () => {
  expect(tillWarnings(check, pl, money)).toEqual([]);
  expect(render(check)).toContain(money(0));
  const large = 100_000_000;
  const html = render({
    ...check,
    cash: { ...side, countedGrosze: large, differenceGrosze: large },
    card: { ...side, expectedGrosze: large, differenceGrosze: -large },
  });
  expect(html).toContain('+' + money(large));
  expect(html).toContain('−' + money(large));
  expect(html.match(/role="status"/g)).toHaveLength(2);
});

it.each(['-0,01', '−1', '-١٢٫٣٤'])(
  'rejects negative counts %s without clearing the terminal',
  (text) => {
    expect(parseTillAmount(text)).toBeNull();
    expect(parseTerminalAmount(text)).toBeUndefined();
  },
);

it.each([{ countedGrosze: -1 }, { expectedGrosze: -1 }])(
  'hides impossible terminal totals %j but keeps the weekly shortage',
  (invalid) => {
    const html = render({
      ...check,
      card: { ...side, ...invalid },
      week: { ...check.week, cashDifferenceGrosze: -1 },
    });
    expect(html).not.toContain('Terminal:');
    expect(html).toContain('−' + money(1));
  },
);

const report = {
  from: date,
  to: date,
  scope: 'location',
  location: { currency: 'PLN' },
  totals: { completed: 1, paid: 1, revenueGrosze: 1200 },
  payments: [{ method: 'cash', paid: 1, revenueGrosze: 1200 }],
  tips: { totalGrosze: 0 },
} as SalonReport;
it.each([
  { payments: undefined },
  { payments: [null] },
  { payments: [{ method: 'cash', revenueGrosze: 1.5 }] },
  { totals: undefined },
  { totals: { ...report.totals, paid: 2 } },
  { location: {} },
  { tips: {} },
  { bonusPayment: { serviceGrosze: 100 } },
])('does not present an invalid day report %j', (partial) => {
  expect(tillOf({ ...report, ...partial } as SalonReport, date)).toBeNull();
});

const close = {
  date,
  currency: 'PLN',
  visitsCashGrosze: 1200,
  vouchersCashGrosze: 500,
  otherPayments: [],
} as unknown as TillClose;
it.each([
  { otherPayments: undefined },
  { otherPayments: [null] },
  { otherPayments: [{ method: 'card' }] },
  { visitsCashGrosze: 1.5 },
  { vouchersCashGrosze: undefined },
  { bonusesGrosze: 1.5 },
  { currency: 'EUR' },
  { bonusesGrosze: Number.MAX_SAFE_INTEGER },
])('falls back to the visit report for an unusable closing %j', (partial) => {
  expect(tillOf(report, date, { ...close, ...partial } as TillClose)).toEqual(tillOf(report, date));
});
