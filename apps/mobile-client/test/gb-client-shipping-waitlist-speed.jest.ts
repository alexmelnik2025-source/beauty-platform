import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, ClientApi, type PublicLocation, type ClientWaitlistEntry } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OpenBooking } from '../src/screens/OpenBooking';
import { ShippingOrders } from '../src/screens/ShippingOrders';
import { PushVisit } from '../src/screens/PushVisit';
import { WaitlistOfferCard } from '../src/screens/WaitlistOfferCard';
import { Button, ErrorText } from '../src/ui';

jest.mock('react-native', () => ({
  StyleSheet: { create: (s: unknown) => s },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  ActivityIndicator: () => null,
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
}));
jest.mock('../src/screens/VisitScreen', () => ({ VisitScreen: jest.fn(() => null) }));
jest.mock('../src/ui', () => ({
  colors: {},
  Heading: () => null,
  Button: jest.fn(() => null),
  LoadingCards: () => null,
  ErrorText: jest.fn(() => null),
}));

let root: ReturnType<typeof createRoot>;
const api = new ClientApi('', { get: async () => null, set: async () => {} });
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
  jest.useRealTimers();
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const t = DICTIONARIES.pl;
const noop = () => {};
const press = async (label: string) => {
  const button = jest.mocked(Button).mock.calls.findLast(([p]) => p.label === label);
  expect(button).toBeDefined();
  await act(async () => button![0].onPress());
};

it('keeps a pending push read and the retry state when callbacks change', async () => {
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const pending = Promise.withResolvers<never>();
  const load = jest
    .spyOn(api, 'appointment')
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new ApiError(401, 'expired'));
  const render = (onSessionEnded: () => void) =>
    act(async () =>
      root.render(
        createElement(PushVisit, {
          api,
          id: 'visit',
          t,
          locale: 'pl',
          onBack: noop,
          onChanged: noop,
          onBook: noop,
          onSessionEnded,
        }),
      ),
    );
  const ended = jest.fn<() => void>();
  await render(noop);
  await render(ended);
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0]![1]?.aborted).toBe(false);
  await act(async () => pending.reject(new TypeError('offline')));
  await render(() => ended());
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(t.error.network);
  expect(load).toHaveBeenCalledTimes(1);
  await press(t.retry);
  expect(load).toHaveBeenCalledTimes(2);
  expect(ended).toHaveBeenCalledTimes(1);
});

it('does not restart shipping history on locale change and retries exactly once', async () => {
  const pending = Promise.withResolvers<never>();
  const load = jest
    .spyOn(api, 'shippingOrders')
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ orders: [] });
  const render = (locale: 'pl' | 'en') =>
    act(async () =>
      root.render(createElement(ShippingOrders, { api, t: DICTIONARIES[locale], locale })),
    );
  await render('pl');
  expect(load).not.toHaveBeenCalled();
  await press(t.shipping.orders);
  await render('en');
  expect(load).toHaveBeenCalledTimes(1);
  await act(async () => pending.reject(new TypeError('offline')));
  const en = DICTIONARIES.en;
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(en.error.network);
  await press(en.retry);
  await press(en.shipping.orders);
  await press(en.shipping.orders);
  expect(load).toHaveBeenCalledTimes(2);
});

it('keeps the booking indicator mounted and delivers the salon to the latest handler', async () => {
  const pending = Promise.withResolvers<PublicLocation>();
  const load = jest.spyOn(api, 'salon').mockReturnValue(pending.promise);
  const render = (onLoaded: () => void) =>
    act(async () =>
      root.render(
        createElement(OpenBooking, { api, t, slug: 'gb', name: 'Studio', onBack: noop, onLoaded }),
      ),
    );
  const loaded = jest.fn<() => void>();
  await render(noop);
  await render(loaded);
  expect(Button).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledTimes(1);
  const salon = { slug: 'gb' } as PublicLocation;
  await act(async () => pending.resolve(salon));
  expect(loaded).toHaveBeenCalledWith(salon);
});

it.each(['normal', 'clock jump'])(
  'reports expiry once even when the parent replaces onResult (%s)',
  async (mode) => {
    jest.useFakeTimers();
    const entry = {
      id: 'gb',
      salon: { timezone: 'Europe/Warsaw' },
      offer: {
        date: '2027-01-15',
        time: '12:00',
        expiresAt: new Date(Date.now() + 61000).toISOString(),
      },
    } as ClientWaitlistEntry;
    const result = jest.fn<(action: string) => void>();
    const render = () =>
      act(async () =>
        root.render(
          createElement(WaitlistOfferCard, {
            entry,
            api,
            t,
            locale: 'pl',
            onSessionEnded: noop,
            onResult: (action) => result(action),
          }),
        ),
      );
    await render();
    await act(async () => {
      if (mode === 'clock jump') {
        jest.setSystemTime(Date.now() + 61000);
        jest.advanceTimersByTime(999);
      } else jest.advanceTimersByTime(60999);
    });
    expect(result).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    await render();
    expect(result.mock.calls).toEqual([['offerGone']]);
  },
);

it.each(['push', 'booking'])(
  'leaves %s only once on a double tap after a network error',
  async (screen) => {
    const onBack = jest.fn<() => void>();
    jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
    const offline = new TypeError('offline');
    jest.spyOn(api, 'appointment').mockRejectedValue(offline);
    jest.spyOn(api, 'salon').mockRejectedValue(offline);
    await act(async () =>
      root.render(
        screen === 'push'
          ? createElement(PushVisit, {
              api,
              t,
              id: 'push',
              locale: 'pl',
              onBack,
              onBook: noop,
              onSessionEnded: noop,
              onChanged: noop,
            })
          : createElement(OpenBooking, {
              api,
              t,
              slug: 'booking',
              name: '',
              onBack,
              onLoaded: noop,
            }),
      ),
    );
    expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(t.error.network);
    const label = screen === 'push' ? t.visit.back : t.book.back;
    const back = jest.mocked(Button).mock.calls.findLast(([p]) => p.label === label)![0].onPress;
    await act(async () => {
      back();
      back();
    });
    expect(onBack).toHaveBeenCalledTimes(1);
  },
);
