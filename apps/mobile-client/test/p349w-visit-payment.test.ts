import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ClientAppointment, VisitCoupons } from '../src/api';
import { formatPrice } from '../src/format';
import { pl } from '../src/locales/pl';
import { VisitPayment } from '../src/screens/VisitPayment';
import { visitCardWords } from '../src/screens/visitCardWords';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const visit = { currency: 'PLN', service: { priceGrosze: 5000 } } as ClientAppointment;
const money = (amount: number) => formatPrice(amount, 'PLN', 'pl');
const words = visitCardWords.pl;

function render(changes: Partial<ComponentProps<typeof VisitPayment>>) {
  const html = renderToStaticMarkup(
    createElement(VisitPayment, {
      t: pl,
      locale: 'pl',
      visit,
      productsGrosze: 0,
      couponsOpen: true,
      couponsReady: true,
      couponFailure: null,
      turning: null,
      busy: false,
      onCoupon: vi.fn(),
      bonus: null,
      ...changes,
    }),
  );
  return { html, text: html.replace(/<[^>]+>/g, '') };
}

it('shows both zero price and zero due without optional amounts or coupon lists', () => {
  const { text } = render({ visit: { ...visit, service: { ...visit.service, priceGrosze: 0 } } });
  expect(text).toBe(words.payment + pl.visit.price + money(0) + words.toPay + money(0));
});

it('shows a fully covered visit once even when the coupon list is incomplete', () => {
  const coupon = { id: 'free', name: 'Gift', discountGrosze: 5000 };
  const { text } = render({
    visit: { ...visit, discountGrosze: 5000, coupons: [coupon] } as ClientAppointment,
    coupons: { applied: [coupon] } as VisitCoupons,
  });
  expect(text).toBe(
    words.payment +
      pl.visit.price +
      money(5000) +
      pl.visit.couponUsed +
      ': Gift−' +
      money(5000) +
      words.toPay +
      money(0),
  );
});

it('locks the pending switch and announces its amount without reducing the confirmed total', () => {
  const coupon = { id: 'half', name: 'Half', discountGrosze: 2500 };
  const { html, text } = render({
    coupons: { available: [coupon] } as VisitCoupons,
    busy: true,
    turning: { id: coupon.id, on: true },
  });
  const control = html.match(/<[^>]*aria-label="[^"]*Half[^"]*"[^>]*>/)?.[0];
  expect(control).toContain(`aria-label="${pl.visit.couponUsed}: Half, −${money(2500)}"`);
  expect(control).toContain('disabled');
  expect(text.endsWith(words.toPay + money(5000))).toBe(true);
});
