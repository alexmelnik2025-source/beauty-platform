import { expect, it, jest } from '@jest/globals';
import { createElement, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ClientApi, Locale } from '../src/api';
import type { BookingProduct } from '../src/bookingProducts';
import { formatPrice } from '../src/format';
import { DICTIONARIES, fill } from '../src/i18n';
import { BookingProductsCard } from '../src/screens/BookingProductsCard';
import { bookingProductsWords } from '../src/screens/bookingProductsWords';
import { reserveBookingProducts } from '../src/screens/BookingScreen';
import { cartText } from '../src/shop';
import { Button } from '../src/ui';

type Control = {
  accessibilityLabel: string;
  accessibilityRole: string;
  disabled: boolean;
  onPress: () => void;
};
const mockControls: Control[] = [];
jest.mock('expo-secure-store', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: ({
    children,
    role,
    accessibilityLabel,
    accessibilityLiveRegion,
  }: {
    children: ReactNode;
    role?: string;
    accessibilityLabel?: string;
    accessibilityLiveRegion?: string;
  }) =>
    createElement(
      'div',
      { role, 'aria-label': accessibilityLabel, 'aria-live': accessibilityLiveRegion },
      children,
    ),
  Text: ({ children, role }: { children: ReactNode; role?: string }) =>
    createElement('span', { role }, children),
}));
jest.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Button: jest.fn(() => null),
  ErrorText: ({ children }: { children: ReactNode }) =>
    createElement('div', { role: 'alert' }, children),
  Pressable: (props: Control) => {
    mockControls.push(props);
    return null;
  },
}));

const wax: BookingProduct = {
  id: 'wax',
  name: 'Wax',
  brand: null,
  photoId: null,
  priceGrosze: 1250,
  available: true,
  stockQuantity: 2,
  category: null,
  catalogProductId: null,
  description: null,
};
const oil = { ...wax, id: 'oil', name: 'Oil', priceGrosze: 735 };
const items = {
  currency: 'PLN',
  previous: [wax],
  other: [oil, { ...oil, id: 'mask', name: 'Mask' }],
};
function render(
  locale: Locale,
  overrides: Partial<ComponentProps<typeof BookingProductsCard>> = {},
) {
  mockControls.length = 0;
  jest.mocked(Button).mockClear();
  const change = jest.fn();
  const retry = jest.fn();
  const html = renderToStaticMarkup(
    createElement(BookingProductsCard, {
      items,
      locale,
      t: DICTIONARIES[locale],
      selected: [],
      disabled: false,
      change,
      retry,
      failure: null,
      ...overrides,
    }),
  );
  return { html, change, retry };
}
function button(label: string) {
  const matches = mockControls.filter((c) => c.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  expect(matches[0]!.accessibilityRole).toBe('button');
  return matches[0]!;
}

it('shows no groups, totals or actions without a catalog', () => {
  const { html } = render('en', { items: null });
  expect(html).toContain(bookingProductsWords.en.heading);
  expect(html).not.toMatch(/role="group"|aria-live|role="alert"/);
  expect(mockControls).toHaveLength(0);
  expect(Button).not.toHaveBeenCalled();
});

it('offers only the previous product before selection and reports the first increment', () => {
  const { html, change } = render('en');
  expect(html).toContain('>Wax<');
  expect(html).not.toMatch(/Oil|Mask|aria-live/);
  expect(mockControls).toHaveLength(2);
  const add = button(DICTIONARIES.en.visitProducts.reserve + ': Wax');
  expect(add.disabled).toBe(false);
  add.onPress();
  expect(change.mock.calls).toEqual([[wax, 1]]);
});

it.each<[Locale, string, string]>([
  ['pl', '1 produkt', '3 produkty'],
  ['en', '1 product', '3 products'],
  ['uk', '1 товар', '3 товари'],
  ['ru', '1 товар', '3 товара'],
])(
  '%s counts units, announces totals and limits each product independently',
  (locale, one, three) => {
    const words = bookingProductsWords[locale];
    const t = DICTIONARIES[locale];
    const total = (amount: number) =>
      fill(words.after, { amount: formatPrice(amount, 'PLN', locale) });
    const single = render(locale, { items: { ...items, other: [] }, selected: ['wax'] });
    expect(single.html).toContain('>' + one + '<');
    expect(single.html).toContain(total(1250));
    expect(single.html).not.toContain(words.more);
    expect(button(t.visitProducts.reserve + ': Wax').disabled).toBe(false);
    const { html, change } = render(locale, { selected: ['wax', 'oil', 'wax'] });
    for (const heading of [words.heading, words.previous, words.more])
      expect(html).toContain('role="heading">' + heading + '<');
    expect(html).toContain(words.hint);
    expect(html).toContain('role="group" aria-label="Wax"');
    expect(html).toContain('role="group" aria-label="Oil"');
    expect(html).not.toContain('Mask');
    expect(html).toContain('>2<');
    expect(html).toContain('>1<');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('>' + three + '<');
    expect(html).toContain(total(3235));
    expect(button(words.buyMore).disabled).toBe(false);
    expect(button(t.visitProducts.reserve + ': Wax').disabled).toBe(true);
    const decrease = button(cartText[locale].decrease + ': Wax');
    const add = button(t.visitProducts.reserve + ': Oil');
    expect(decrease.disabled).toBe(false);
    expect(add.disabled).toBe(false);
    decrease.onPress();
    add.onPress();
    expect(change.mock.calls).toEqual([
      [wax, -1],
      [oil, 1],
    ]);
  },
);

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  '%s exposes a localized reload action and clears the error after recovery',
  (locale) => {
    const t = DICTIONARIES[locale];
    const failure = { cause: new TypeError('Network request failed') };
    const { html, retry } = render(locale, { items: null, failure });
    expect(html).toContain('role="alert">' + t.error.network + '<');
    expect(mockControls).toHaveLength(0);
    expect(Button).toHaveBeenCalledTimes(1);
    const action = jest.mocked(Button).mock.calls[0]![0];
    expect(action).toMatchObject({ label: t.retry, disabled: false });
    action.onPress();
    expect(retry).toHaveBeenCalledTimes(1);
    const pending = render(locale, { disabled: true, failure, selected: ['oil'] });
    expect(pending.html).toContain('>Oil<');
    expect(jest.mocked(Button).mock.calls[0]![0].disabled).toBe(true);
    expect(mockControls).toHaveLength(4);
    for (const control of mockControls) expect(control.disabled).toBe(true);
    const recovered = render(locale, { selected: ['oil'] });
    expect(recovered.html).not.toContain('role="alert"');
    expect(Button).not.toHaveBeenCalled();
    expect(button(t.visitProducts.reserve + ': Oil').disabled).toBe(false);
  },
);

it('keeps the first reservation and continues after the second unit fails', async () => {
  const response = {
    currency: 'PLN',
    canChange: true,
    reservations: [],
    totalGrosze: 0,
    available: [],
  };
  const reserveByToken = jest
    .fn<ClientApi['reserveByToken']>()
    .mockResolvedValueOnce(response)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(response);
  await expect(
    reserveBookingProducts({ reserveByToken }, 'visit', ['wax', 'wax', 'oil']),
  ).resolves.toEqual({ confirmed: 2, unconfirmed: 1 });
  expect(reserveByToken.mock.calls).toEqual([
    ['visit', 'wax'],
    ['visit', 'wax'],
    ['visit', 'oil'],
  ]);
});
