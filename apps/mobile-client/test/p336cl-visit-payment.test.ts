import { createElement, type ComponentProps } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ClientAppointment, VisitCoupons } from '../src/api';
import { bonusMoney } from '../src/bonus';
import { formatPrice } from '../src/format';
import { DICTIONARIES } from '../src/i18n';
import { paymentNoticeAmount } from '../src/paymentNotice';
import { VisitPayment } from '../src/screens/VisitPayment';
import { useLargeText } from '../src/screens/useLargeText';
import { Button } from '../src/ui';

vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return { ...native, View: vi.fn((props: ViewProps) => createElement(native.View, props)) };
});
vi.mock('../src/screens/useLargeText', () => ({ useLargeText: vi.fn(() => false) }));
vi.mock('../src/ui', async (original) => ({
  ...(await original<typeof import('../src/ui')>()),
  Button: vi.fn(() => null),
}));

const money = (n: number) => formatPrice(n, 'PLN', 'pl');
const visit = {
  currency: 'PLN',
  service: { priceGrosze: 10001 },
  discountGrosze: 201,
  reservedBonusGrosze: 99,
  paidBonusGrosze: 1,
  coupons: [{ id: 'a', name: 'Winter', discountGrosze: 101 }],
} as ClientAppointment;
function card(overrides: Partial<ComponentProps<typeof VisitPayment>> = {}) {
  return renderToStaticMarkup(
    createElement(
      View,
      { style: { width: 320 } },
      createElement(VisitPayment, {
        t: DICTIONARIES.pl,
        locale: 'pl',
        visit,
        productsGrosze: 302,
        couponsOpen: true,
        couponsReady: true,
        couponFailure: null,
        turning: null,
        busy: false,
        onCoupon: vi.fn(),
        bonus: null,
        ...overrides,
      }),
    ),
  );
}

it('keeps every grosz and describes the applied coupon while a change is blocked', () => {
  const html = card({ busy: true, coupons: { available: [null] } as unknown as VisitCoupons });
  expect(html).toContain(money(10002));
  expect(html).toContain('−' + money(100));
  expect(html).toContain(
    'aria-label="' + DICTIONARIES.pl.visit.couponUsed + ': Winter, −' + money(101) + '"',
  );
  expect(html).toMatch(/<input[^>]*disabled/);
});

it('does not show a fabricated total when the service is missing', () => {
  const html = card({ visit: { currency: 'PLN' } as ClientAppointment });
  expect(html.match(/>—</g)).toHaveLength(2);
});

it('does not concatenate a malformed price with the product amount', () => {
  const html = card({
    visit: { ...visit, service: { priceGrosze: '10001' } } as unknown as ClientAppointment,
  });
  expect(html.match(/>—</g)).toHaveLength(2);
});

it('keeps the discount visible when a coupon has no name', () => {
  const html = card({
    visit: { ...visit, coupons: [{ id: 'a', discountGrosze: 101 }] } as ClientAppointment,
  });
  expect(html).toContain('−' + money(201));
  expect(html).not.toContain('<input');
});

it('lets rows wrap at 320px and stacks them at 200% text size', () => {
  const layout = (scale: number) => {
    vi.mocked(useLargeText).mockReturnValue(scale >= 1.5);
    vi.mocked(View).mockClear();
    card();
    return vi
      .mocked(View)
      .mock.calls.map(([props]) => StyleSheet.flatten(props.style))
      .filter((style) => style?.borderTopWidth);
  };
  const normal = layout(1);
  const large = layout(2);
  vi.mocked(useLargeText).mockReturnValue(false);
  expect(normal.length).toBeGreaterThan(2);
  expect(large).toHaveLength(normal.length);
  for (const row of normal) expect(row).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
  for (const row of large)
    expect(row).toMatchObject({ flexDirection: 'column', alignItems: 'stretch' });
});

it('blocks retry during a change and coalesces two immediate retries after failure', async () => {
  const retry = vi.fn(async () => {});
  const couponFailure = { message: 'Offline', retry };
  card({ busy: true, couponFailure });
  const button = () => vi.mocked(Button).mock.lastCall![0];
  expect(button().disabled).toBe(true);
  card({ couponFailure });
  expect(button().label).toBe(DICTIONARIES.pl.retry);
  await Promise.all([button().onPress(), button().onPress()]);
  expect(retry).toHaveBeenCalledTimes(1);
  await button().onPress();
  expect(retry).toHaveBeenCalledTimes(2);
});

it('rounds decimal bonus credits and debits symmetrically at half a grosz', () => {
  expect(bonusMoney(1.005, 'pl', true)).toBe('+' + money(101));
  expect(bonusMoney(-1.005, 'pl', true)).toBe(money(-101));
  expect(bonusMoney(1.00499, 'pl', true)).toBe('+' + money(100));
});

it('does not combine conflicting payment details or reuse a previous disclosure', () => {
  const amount = { path: 'amountGrosze', message: '1' };
  const currency = { path: 'currency', message: 'PLN' };
  expect(paymentNoticeAmount([currency, amount])).toEqual({ value: 1, currency: 'PLN' });
  expect(paymentNoticeAmount([amount])).toBeNull();
  expect(paymentNoticeAmount([amount, currency, { ...currency, message: 'EUR' }])).toBeNull();
  expect(paymentNoticeAmount([amount, currency, { ...amount, message: '10' }])).toBeNull();
});
