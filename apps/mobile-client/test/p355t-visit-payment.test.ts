import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ClientAppointment, VisitCoupons } from '../src/api';
import { formatPrice } from '../src/format';
import { pl } from '../src/locales/pl';
import { VisitPayment } from '../src/screens/VisitPayment';
import { visitCardWords } from '../src/screens/visitCardWords';
import { Button } from '../src/ui';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/ui', async (original) => ({
  ...(await original<typeof import('../src/ui')>()),
  Button: vi.fn(() => null),
}));

const visit = {
  currency: 'PLN',
  service: { priceGrosze: 10000 },
  paidBonusGrosze: 7000,
  discountGrosze: 0,
} as ClientAppointment;
const coupon = { id: 'a', name: 'Spring', discountGrosze: 3001 };
const money = (n: number) => formatPrice(n, 'PLN', 'pl');
const due = visitCardWords.pl.toPay;

function card(props: Partial<ComponentProps<typeof VisitPayment>>) {
  const html = renderToStaticMarkup(
    createElement(VisitPayment, {
      t: pl,
      locale: 'pl',
      visit,
      productsGrosze: 1,
      couponsOpen: true,
      couponsReady: true,
      couponFailure: null,
      turning: null,
      busy: false,
      onCoupon: vi.fn(),
      bonus: null,
      ...props,
    }),
  );
  return html.replace(/<[^>]+>/g, '');
}

it('keeps the unpaid balance through a failed coupon load and a double retry until application is confirmed', async () => {
  const request = Promise.withResolvers<VisitCoupons>();
  const load = vi.fn(() => request.promise);
  let coupons: VisitCoupons | undefined;
  const retry = async () => {
    coupons = await load();
  };
  const failed = card({ couponFailure: { message: 'Offline', retry } });
  expect(failed).toContain('Offline');
  expect(failed).toContain(due + money(3001));

  const button = vi.mocked(Button).mock.lastCall![0];
  expect(button.label).toBe(pl.retry);
  const first = button.onPress();
  await Promise.resolve();
  await button.onPress();
  expect(load).toHaveBeenCalledOnce();
  request.resolve({ available: [coupon] } as VisitCoupons);
  await first;

  const pending = card({ coupons, busy: true, turning: { id: coupon.id, on: true } });
  expect(pending).not.toContain('Offline');
  expect(pending).toContain('Spring−' + money(3001));
  expect(pending).toContain(due + money(3001));
  const confirmed = card({
    coupons,
    visit: { ...visit, discountGrosze: 3001, coupons: [coupon] } as ClientAppointment,
  });
  expect(confirmed).toContain(due + money(0));
});

it('does not present a string bonus payment as zero or as a confirmed payment', () => {
  const malformed = { ...visit, paidBonusGrosze: '7000' } as unknown as ClientAppointment;
  expect(card({ visit: malformed })).toContain(due + '—');
});

it('keeps the unitemized discount when one of two applied coupon amounts is a string', () => {
  const malformed = {
    ...visit,
    discountGrosze: 501,
    coupons: [
      { ...coupon, discountGrosze: 201 },
      { id: 'b', name: 'Gift', discountGrosze: '100' },
    ],
  } as unknown as ClientAppointment;
  const text = card({ visit: malformed });
  expect(text).toContain('Spring−' + money(201));
  expect(text).toContain(pl.visit.discount + '−' + money(300));
  expect(text).not.toContain('−—');
  expect(text).toContain(due + money(2500));
});

it('does not silently subtract a string promo amount from the displayed discount', () => {
  const malformed = {
    ...visit,
    discountGrosze: 501,
    promoCode: { code: 'SALE', discountGrosze: '501' },
  } as unknown as ClientAppointment;
  const text = card({ visit: malformed });
  expect(text).toContain(pl.visit.discount + '−' + money(501));
  expect(text).not.toContain('−—');
  expect(text).toContain(due + money(2500));
});
