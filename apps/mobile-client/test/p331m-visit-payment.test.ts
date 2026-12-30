import { createElement, useEffect, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientAppointment, type Hold } from '../src/api';
import { formatPrice } from '../src/format';
import { DICTIONARIES } from '../src/i18n';
import { PaidFromWallet, PaymentRow, VisitPayment } from '../src/screens/VisitPayment';
import { selectVisitBonus, VisitBonus } from '../src/screens/booking/VisitBonus';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useRef: (current: unknown) => ({ current }),
  useEffectEvent: (fn: unknown) => fn,
  useState: vi.fn(),
  useEffect: vi.fn(),
}));

const api = new ClientApi('', { get: async () => null, set: async () => {} });
const visit = {
  id: 'a',
  status: 'confirmed',
  start: '2099-01-01T10:00:00Z',
  availableBonusGrosze: 2500,
  discountGrosze: 1300,
  service: { priceGrosze: 12000 },
  currency: 'PLN',
} as ClientAppointment;
const props = { t: DICTIONARIES.ru, locale: 'ru' as const };
const bonus = {
  ...props,
  api,
  selected: 0,
  disabled: false,
  onSessionEnded: vi.fn(),
  onSelect: vi.fn(),
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('keeps the server discount and products in the total without a coupon list', () => {
  const html = renderToStaticMarkup(
    createElement(VisitPayment, {
      ...props,
      visit,
      productsGrosze: 400,
      couponsOpen: true,
      couponsReady: true,
      couponFailure: null,
      turning: null,
      busy: false,
      onCoupon: vi.fn(),
      bonus: null,
    }),
  );
  expect(html).toContain(formatPrice(11100, 'PLN', 'ru'));
});

it('keeps the paid bonus when vouchers are missing', () => {
  const html = renderToStaticMarkup(
    createElement(PaidFromWallet, {
      locale: 'ru',
      currency: 'PLN',
      payment: { bonusGrosze: 2500 } as NonNullable<ClientAppointment['payment']>,
    }),
  );
  expect(html).toContain('−' + formatPrice(2500, 'PLN', 'ru'));
});

it('allows a large amount and switch to wrap inside a 320px card', () => {
  const html = renderToStaticMarkup(
    createElement(PaymentRow, {
      label: 'Бонусы',
      amount: '123 456 789,00 PLN',
      toggle: { on: true, disabled: false, onChange: vi.fn() },
    }),
  );
  expect(html).toContain('aria-label="Бонусы, 123 456 789,00 PLN"');
  expect(html.match(/r-flexWrap-/g)).toHaveLength(2);
});

it.each([{ start: '' }, { id: 'other' }, { status: undefined }])(
  'does not repeat a write after an invalid refresh %j',
  async (partial) => {
    vi.spyOn(api, 'appointment').mockResolvedValue({ ...visit, ...partial } as ClientAppointment);
    const write = vi.spyOn(api, 'reserveBonus').mockResolvedValue(visit);
    await expect(selectVisitBonus(api, visit, 2500, true)).rejects.toThrow(TypeError);
    expect(write).not.toHaveBeenCalled();
  },
);

it('rejects an empty save response so the next tap reconciles first', async () => {
  vi.spyOn(api, 'reserveBonus').mockResolvedValue({} as ClientAppointment);
  await expect(selectVisitBonus(api, visit, 2500, false)).rejects.toThrow(TypeError);
});

it('offers a retry for an incomplete quote', async () => {
  const update = vi.fn();
  vi.mocked(useState).mockImplementation((initial?: unknown) => [initial, update]);
  vi.spyOn(api, 'visitBonus').mockResolvedValue({} as { availableGrosze: number });
  VisitBonus({ ...bonus, hold: { holdId: 'h' } as Hold });
  vi.mocked(useEffect).mock.calls.at(-1)![0]();
  await vi.waitFor(() => expect(update).toHaveBeenCalledWith(expect.any(TypeError)));
});

it('sends the original amount only once for two immediate bonus switch presses', () => {
  vi.mocked(useState).mockImplementation((initial?: unknown) => [initial, vi.fn()]);
  const row = vi.fn(() => createElement('div'));
  let press: (() => void) | undefined;
  VisitBonus({
    ...bonus,
    quoted: 2500,
    fit: () => 1200,
    row: (line) => {
      press = line.toggle;
      return row();
    },
  });
  press!();
  press!();
  expect(bonus.onSelect).toHaveBeenCalledExactlyOnceWith(2500, false);
});
