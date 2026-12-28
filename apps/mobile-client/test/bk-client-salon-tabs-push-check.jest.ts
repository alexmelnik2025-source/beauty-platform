import { Text, Linking } from 'react-native';
import { OpenNow } from '../src/OpenNow';
import { TierBadge } from '../src/TierBadge';
import { useVisitLink } from '../src/screens/VisitQuickActions';
import { visitCopy } from '../src/locales/visitCopy';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, ClientApi, type ClientAppointment } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { PushVisit } from '../src/screens/PushVisit';
import { VisitScreen } from '../src/screens/VisitScreen';
import { Button, ErrorText } from '../src/ui';

jest.mock('react-native', () => ({
  ScrollView: ({ children }: { children: ReactNode }) => children,
  View: ({ children }: { children: ReactNode }) => children,
  Text: jest.fn(() => null),
  Platform: { OS: 'ios' },
  Linking: { openURL: jest.fn() },
  StyleSheet: { create: (s: unknown) => s },
}));
jest.mock('../src/screens/VisitScreen', () => ({ VisitScreen: jest.fn(() => null) }));
jest.mock('../src/ui', () => ({
  Button: jest.fn(() => null),
  LoadingCards: () => null,
  colors: {},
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

const t = DICTIONARIES.ru;
const push = (onSessionEnded = jest.fn()) =>
  createElement(PushVisit, {
    api,
    t,
    locale: 'ru',
    id: 'bk',
    onSessionEnded,
    onBack: jest.fn(),
    onBook: jest.fn(),
    onChanged: jest.fn(),
  });

it('opens the current cancelled appointment after an offline retry', async () => {
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const visit = { id: 'bk', status: 'cancelled' } as ClientAppointment;
  const load = jest
    .spyOn(api, 'appointment')
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(visit);
  await act(async () => root.render(push()));
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(t.error.network);
  const retry = jest.mocked(Button).mock.lastCall![0];
  expect(retry.label).toBe(t.retry);
  await act(async () => retry.onPress());
  expect(load.mock.calls).toEqual([
    ['bk', expect.any(AbortSignal)],
    ['bk', expect.any(AbortSignal)],
  ]);
  expect(jest.mocked(VisitScreen).mock.lastCall?.[0].visit).toBe(visit);
});

it.each([401, 404])(
  'handles push error %i without showing a stale visit or retry',
  async (status) => {
    jest.spyOn(api, 'signedIn', 'get').mockReturnValue(status !== 401);
    jest.spyOn(api, 'appointment').mockRejectedValue(new ApiError(status, 'internal'));
    const ended = jest.fn();
    await act(async () => root.render(push(ended)));
    expect(ended).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(
      status === 404 ? t.error.notFound : undefined,
    );
    expect(VisitScreen).not.toHaveBeenCalled();
    expect(jest.mocked(Button).mock.calls.map(([p]) => p.label)).not.toContain(t.retry);
  },
);

it('reports a refused native link and allows retry', async () => {
  const copy = visitCopy.ru;
  const open = jest
    .mocked(Linking.openURL)
    .mockRejectedValueOnce(new Error('Cannot open URL'))
    .mockResolvedValueOnce(undefined);
  function Route() {
    const link = useVisitLink({
      success: copy.directionsOpened,
      openError: copy.openLinkError,
      getUrl: () => 'https://example.test/visit',
    });
    return createElement(
      Fragment,
      null,
      createElement(Button, { label: t.visit.directions, onPress: () => void link.open() }),
      link.message,
    );
  }
  await act(async () => root.render(createElement(Route)));
  const button = () => jest.mocked(Button).mock.lastCall![0];
  await act(async () => button().onPress());
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(copy.openLinkError);
  await act(async () => button().onPress());
  expect(open).toHaveBeenCalledTimes(2);
  expect(jest.mocked(Text).mock.lastCall?.[0].children).toBe(copy.directionsOpened);
});

it('hides blank tiers and speaks the full name of a long tier', () => {
  const badge = (name: string) =>
    TierBadge({
      t,
      tier: {
        basis: 'visits',
        periodDays: 90,
        value: 5,
        current: { name, discountPercent: 5 },
        next: null,
      },
    });
  expect(badge('  ')).toBeNull();
  const name = 'Premium Platinum Plus'.repeat(4);
  expect(badge(name)?.props.accessibilityLabel).toBe(fill(t.bonuses.tier, { name }));
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'uses Tokyo opening hours through a break and drops stale hours at midnight (%s)',
  async (locale) => {
    const t = DICTIONARIES[locale];
    jest.useFakeTimers({ now: Date.parse('2026-12-18T03:00:00Z') });
    try {
      const timezone = 'Asia/Tokyo';
      const render = (todayHours: { start: string; end: string }[]) =>
        act(async () =>
          root.render(createElement(OpenNow, { salon: { timezone, todayHours }, locale, t })),
        );
      const text = jest.mocked(Text);
      const label = () => text.mock.lastCall?.[0].accessibilityLabel;
      await render([]);
      expect(label()).toBe(t.salon.closedNow);
      await render([
        { start: '09:00', end: '12:00' },
        { start: '13:00', end: '24:00' },
      ]);
      expect(label()).toBe(fill(t.salon.opensToday, { time: '13:00' }));
      jest.setSystemTime(new Date('2026-12-18T14:58:00Z'));
      await act(async () => {
        jest.advanceTimersByTime(60000);
      });
      expect(label()).toBe(t.salon.openUntilMidnight);
      text.mockClear();
      await act(async () => {
        jest.advanceTimersByTime(60000);
      });
      expect(text).not.toHaveBeenCalled();
      await render([]);
      expect(label()).toBe(t.salon.closedNow);
    } finally {
      await act(async () => root.render(null));
      jest.useRealTimers();
    }
  },
);
