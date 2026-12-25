import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Linking, Text } from 'react-native';
import { ClientApi, type UsedProducts } from '../src/api';
import { pl } from '../src/locales/pl';
import { MoveProductsCard } from '../src/screens/MoveProductsCard';
import { UsedProductsCard } from '../src/screens/UsedProductsCard';
import { useVisitLink } from '../src/screens/VisitQuickActions';
import { Button, ErrorText } from '../src/ui';

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Linking: { openURL: jest.fn() },
  View: ({ children }: { children: ReactNode }) => children,
  Text: jest.fn(() => null),
  ActivityIndicator: () => null,
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({
  Button: jest.fn(() => null),
  ErrorText: jest.fn(() => null),
  colors: {},
}));

let root: ReturnType<typeof createRoot>;
const api = new ClientApi('', {
  get: jest.fn<() => Promise<null>>(),
  set: jest.fn<() => Promise<void>>(),
});
const props = { api, t: pl, locale: 'pl', visitId: 'ai' } as const;
const preset = { serviceId: 'cut', staffId: 'ola' };
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
async function pressTwice(label: string) {
  const button = jest.mocked(Button).mock.lastCall![0];
  expect(button.label).toBe(label);
  await act(async () => {
    button.onPress();
    button.onPress();
  });
}

it('does not open a missing or unsafe link and retries only once per pair of taps', async () => {
  const getUrl = jest
    .fn<() => Promise<string>>()
    .mockResolvedValueOnce('  ')
    .mockResolvedValueOnce('javascript:void(0)')
    .mockResolvedValue('https://example.test/calendar');
  function CalendarLink() {
    const link = useVisitLink({
      getUrl,
      success: 'Opened',
      openError: 'Failed',
      missingError: 'Missing',
    });
    return createElement(
      Fragment,
      null,
      createElement(Button, { label: 'Calendar', onPress: () => void link.open() }),
      link.message,
    );
  }
  await act(async () => root.render(createElement(CalendarLink)));
  await pressTwice('Calendar');
  expect(jest.mocked(ErrorText).mock.lastCall![0].children).toBe('Missing');
  await pressTwice('Calendar');
  expect(jest.mocked(ErrorText).mock.lastCall![0].children).toBe('Failed');
  expect(Linking.openURL).not.toHaveBeenCalled();
  await pressTwice('Calendar');
  expect(getUrl).toHaveBeenCalledTimes(3);
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  expect(Linking.openURL).toHaveBeenCalledWith('https://example.test/calendar');
});

it('transfers the quantity exactly once', async () => {
  jest.spyOn(api, 'visitProducts').mockResolvedValue({
    currency: 'PLN',
    canChange: false,
    totalGrosze: 2000,
    available: [],
    reservations: [
      {
        id: 'r',
        productId: 'wax',
        name: 'Wax',
        status: 'reserved',
        quantity: 2,
        unitPriceGrosze: 1000,
        totalGrosze: 2000,
        photoId: null,
        createdAt: '2026-01-01T10:00:00Z',
      },
    ],
  });
  const onBook = jest.fn();
  await act(async () =>
    root.render(
      createElement(MoveProductsCard, { ...props, ...preset, onBook, emptyAction: null }),
    ),
  );
  await pressTwice(pl.visitProducts.moveBook);
  expect(onBook.mock.calls).toEqual([[{ ...preset, productIds: ['wax', 'wax'] }]]);
});

const used: UsedProducts = { currency: 'PLN', nextVisit: null, rebook: preset, products: [] };
it('distinguishes a failed used product request from an empty retry', async () => {
  const read = jest
    .spyOn(api, 'usedProducts')
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValue(used);
  await act(async () =>
    root.render(createElement(UsedProductsCard, { ...props, onBookNext: jest.fn() })),
  );
  expect(jest.mocked(ErrorText).mock.lastCall![0].children).toBe(pl.error.network);
  await pressTwice(pl.retry);
  expect(read).toHaveBeenCalledTimes(2);
  expect(jest.mocked(Text).mock.lastCall![0]).toMatchObject({
    role: 'status',
    children: pl.visitProducts.usedTitle + ': 0',
  });
});

it('names product actions and books the next visit once', async () => {
  jest.spyOn(api, 'usedProducts').mockResolvedValue({
    ...used,
    products: [
      {
        id: 'p',
        name: 'Wax',
        brand: null,
        priceGrosze: 1000,
        photoId: null,
        available: true,
        reservedForNext: false,
      },
    ],
  });
  const onBookNext = jest.fn();
  await act(async () => root.render(createElement(UsedProductsCard, { ...props, onBookNext })));
  expect(jest.mocked(Button).mock.calls.map(([p]) => p.a11yLabel)).toContain(
    pl.visitProducts.saveForNext + ': Wax',
  );
  await pressTwice(pl.visitProducts.bookNext);
  expect(onBookNext.mock.calls).toEqual([[preset]]);
});
