import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, ClientApi, type ClientWaitlistEntry } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { PushVisit } from '../src/screens/PushVisit';
import { WaitlistOfferCard } from '../src/screens/WaitlistOfferCard';
import { Button, ErrorText } from '../src/ui';

jest.mock('react-native', () => ({
  ScrollView: ({ children }: { children: ReactNode }) => children,
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
}));
jest.mock('../src/screens/VisitScreen', () => ({ VisitScreen: jest.fn(() => null) }));
jest.mock('../src/screens/OfflineVisit', () => ({ OfflineVisit: () => null }));
jest.mock('../src/ui', () => ({
  colors: {},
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
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'offers a retry for an offline push visit until the server reports it missing (%s)',
  async (locale) => {
    const t = DICTIONARIES[locale];
    jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
    const load = jest
      .spyOn(api, 'appointment')
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockRejectedValueOnce(new ApiError(404, 'missing', 'NOT_FOUND'));
    const onBack = jest.fn<() => void>();
    await act(async () =>
      root.render(
        createElement(PushVisit, {
          api,
          t,
          locale,
          id: 'visit',
          onBack,
          onBook: () => {},
          onChanged: () => {},
          onSessionEnded: () => {},
        }),
      ),
    );
    expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(t.error.network);
    const buttons = jest.mocked(Button);
    const retry = buttons.mock.lastCall![0];
    expect(retry.label).toBe(t.retry);
    buttons.mockClear();
    await act(async () => retry.onPress());
    expect(load.mock.calls).toEqual([
      ['visit', expect.any(AbortSignal)],
      ['visit', expect.any(AbortSignal)],
    ]);
    expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(t.error.notFound);
    expect(buttons.mock.calls.every(([button]) => button.label === t.visit.back)).toBe(true);
    buttons.mock.lastCall![0].onPress();
    expect(onBack).toHaveBeenCalledTimes(1);
  },
);

it('ignores a late confirmation after leaving the offer card', async () => {
  const entry = {
    id: 'slot',
    salon: { timezone: 'Europe/Warsaw' },
    offer: {
      date: '2027-01-15',
      time: '12:00',
      expiresAt: new Date(Date.now() + 1800000).toISOString(),
      needsPhone: false,
    },
  } as ClientWaitlistEntry;
  const pending = Promise.withResolvers<ClientWaitlistEntry>();
  const send = jest.spyOn(api, 'respondToOffer').mockReturnValue(pending.promise);
  const onResult = jest.fn<() => void>();
  await act(async () =>
    root.render(
      createElement(WaitlistOfferCard, {
        entry,
        api,
        t: DICTIONARIES.pl,
        locale: 'pl',
        onResult,
        onSessionEnded: () => {},
      }),
    ),
  );
  const confirm = jest.mocked(Button).mock.calls[0]![0];
  await act(async () => confirm.onPress());
  expect(send).toHaveBeenCalledWith('slot', 'confirm', undefined);
  await act(async () => root.render(null));
  await act(async () => pending.resolve(entry));
  expect(onResult).not.toHaveBeenCalled();
});
