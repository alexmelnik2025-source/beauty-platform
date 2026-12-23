import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type MarketProfile, type UsedProducts } from '../src/api';
import { ClientMarketContext, useClientMarket } from '../src/clientMarket';
import { pl } from '../src/locales/pl';
import { addressWords } from '../src/locales/marketAddress';
import { MarketAddress } from '../src/screens/MarketAddress';
import { MoveProductsCard } from '../src/screens/MoveProductsCard';
import { UsedProductsCard } from '../src/screens/UsedProductsCard';
import { reserveBookingProducts } from '../src/screens/BookingScreen';
import { Button, ErrorText, FieldInput, Pressable } from '../src/ui';

jest.mock('expo-secure-store', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  ActivityIndicator: () => null,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: jest.fn(() => null),
  Chip: () => null,
  Pressable: jest.fn(() => null),
  ErrorText: jest.fn(() => null),
  FieldInput: jest.fn(() => null),
}));

let root: ReturnType<typeof createRoot>;
let api: ClientApi;
const props = { locale: 'pl', t: pl } as const;
const button = (label: string) =>
  jest
    .mocked(Button)
    .mock.calls.filter(([p]) => p.label === label)
    .at(-1)![0];
const timeout = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(30000);
  });
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  api = new ClientApi('', { get: async () => null, set: async () => {} });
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
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('keeps the edited address through a timeout and closes only on confirmation', async () => {
  const profile: MarketProfile = {
    countries: [
      {
        country: 'PL',
        name: 'Polska',
        defaultLanguage: 'pl',
        currency: 'PLN',
        currencyPrecision: 2,
        addressFields: ['street', 'postalCode', 'city'],
        phonePrefix: '+48',
        localPhonePattern: '^[0-9]{9}$',
        postalCodePattern: '^[0-9]{2}-[0-9]{3}$',
      },
    ],
    selection: {
      country: 'PL',
      address: { street: 'Długa 5', postalCode: '00-001', city: 'Warszawa', phone: '+48501234567' },
    },
  };
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  jest.spyOn(api, 'marketProfile').mockResolvedValue(profile);
  const save = jest
    .spyOn(api, 'saveMarket')
    .mockReturnValueOnce(new Promise(() => {}))
    .mockImplementation(async (selection) => ({ ...profile, selection }));
  function Market() {
    const value = useClientMarket(api, true, sessionEnded);
    return createElement(
      ClientMarketContext.Provider,
      { value },
      createElement(MarketAddress, props),
    );
  }
  const sessionEnded = jest.fn<() => void>();
  await act(async () => root.render(createElement(Market)));
  const trigger = () => jest.mocked(Pressable).mock.lastCall![0];
  await act(async () => {
    trigger().onPress!({} as never);
  });
  const street = () =>
    jest
      .mocked(FieldInput)
      .mock.calls.filter(([p]) => p.accessibilityLabel === pl.shipping.street)
      .at(-1)![0];
  await act(async () => street().onChangeText!('Nowa 4'));
  const submit = () => button(addressWords.pl.save);
  await act(async () => {
    submit().onPress();
    submit().onPress();
  });
  expect(submit().busy).toBe(true);
  expect(save).toHaveBeenCalledTimes(1);
  await timeout();
  expect(save.mock.calls[0]![1].aborted).toBe(true);
  expect(trigger()['aria-expanded']).toBe(true);
  expect(submit().busy).toBe(false);
  expect(street().value).toBe('Nowa 4');
  expect(jest.mocked(ErrorText).mock.lastCall![0].children).toBe(pl.error.network);
  await act(async () => submit().onPress());
  expect(save.mock.calls[1]![0]).toMatchObject({ country: 'PL', address: { street: 'Nowa 4' } });
  expect(trigger()['aria-expanded']).toBe(false);
});

it('passes each waiting piece once and never replays a lost reservation response', async () => {
  const row = {
    id: 'row',
    name: 'Oil',
    productId: 'oil',
    quantity: 1,
    status: 'reserved',
    unitPriceGrosze: 1200,
    totalGrosze: 1200,
    photoId: null,
    createdAt: '2026-01-03T09:00:00Z',
  } as const;
  jest
    .spyOn(api, 'visitProducts')
    .mockResolvedValue({
      currency: 'PLN',
      canChange: false,
      reservations: [row, row],
      available: [],
      totalGrosze: 1200,
    });
  const onBook = jest.fn<({ productIds }: { productIds?: string[] }) => void>();
  await act(async () =>
    root.render(
      createElement(MoveProductsCard, {
        ...props,
        api,
        visitId: 'old',
        serviceId: 'cut',
        staffId: 'ola',
        emptyAction: null,
        onBook,
      }),
    ),
  );
  const move = button(pl.visitProducts.moveBook);
  await act(async () => {
    move.onPress();
    move.onPress();
  });
  expect(onBook.mock.calls).toEqual([[{ serviceId: 'cut', staffId: 'ola', productIds: ['oil'] }]]);
  const write = jest.spyOn(api, 'reserveByToken').mockReturnValue(new Promise(() => {}));
  const result = reserveBookingProducts(api, 'new', onBook.mock.calls[0]![0].productIds!);
  await timeout();
  await expect(result).resolves.toEqual({ confirmed: 0, unconfirmed: 1 });
  expect(write.mock.calls).toEqual([['new', 'oil']]);
});

it('retries a stalled used list and unlocks all actions after a lost write and failed refresh', async () => {
  const data: UsedProducts = {
    currency: 'PLN',
    nextVisit: null,
    rebook: { serviceId: 'cut', staffId: 'ola' },
    products: [
      {
        id: 'oil',
        name: 'Oil',
        brand: null,
        photoId: null,
        priceGrosze: 1200,
        available: true,
        reservedForNext: false,
      },
    ],
  };
  const read = jest
    .spyOn(api, 'usedProducts')
    .mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValueOnce(data)
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValue({
      ...data,
      products: data.products.map((p) => ({ ...p, reservedForNext: true })),
    });
  const write = jest.spyOn(api, 'reserveForNext').mockReturnValue(new Promise(() => {}));
  await act(async () =>
    root.render(
      createElement(UsedProductsCard, { ...props, api, visitId: 'past', onBookNext: jest.fn() }),
    ),
  );
  await timeout();
  expect(jest.mocked(ErrorText).mock.lastCall![0].children).toBe(pl.error.network);
  await act(async () => button(pl.retry).onPress());
  const reserve = jest
    .mocked(Button)
    .mock.calls.find(([p]) => p.a11yLabel === pl.visitProducts.saveForNext + ': Oil')![0];
  await act(async () => reserve.onPress());
  expect(button(pl.visitProducts.bookNext).disabled).toBe(true);
  await timeout();
  expect(button(pl.visitProducts.bookNext).disabled).toBe(false);
  expect(button(pl.retry).disabled).toBe(false);
  await act(async () => button(pl.retry).onPress());
  expect(read).toHaveBeenCalledTimes(4);
  expect(write.mock.calls).toEqual([['past', 'oil']]);
});
