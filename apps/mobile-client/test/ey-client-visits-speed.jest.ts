import { Platform, RefreshControl, type GestureResponderEvent } from 'react-native';
import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ComponentProps, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ClientApi, ClientAppointment } from '../src/api';
import { pl } from '../src/locales/pl';
import { formatDay } from '../src/format';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { VisitScreen } from '../src/screens/VisitScreen';
import { Pressable } from '../src/ui';
import { visitRows } from '../src/screens/visitRows';

jest.mock('../src/storage', () => ({ tokenStore: { get: jest.fn() } }));
jest.mock('../src/screens/profile/ProfileIcon', () => ({}));
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  RefreshControl: jest.fn(() => null),
  ScrollView: ({ children, refreshControl }: { children: ReactNode; refreshControl: ReactNode }) =>
    createElement(Fragment, null, refreshControl, children),
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  ErrorText: () => null,
  Button: () => null,
  Heading: () => null,
  LoadingCards: () => null,
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: jest.fn(() => null),
}));
jest.mock('../src/screens/VisitScreen', () => ({
  VisitScreen: jest.fn(() => null),
}));
jest.mock('../src/screens/visitRows', () => ({
  visitRows: jest.fn(
    jest.requireActual<typeof import('../src/screens/visitRows')>('../src/screens/visitRows')
      .visitRows,
  ),
}));

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.clearAllMocks();
});

function mount(api: Partial<ClientApi>) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  const props: ComponentProps<typeof VisitsScreen> = {
    api: {
      signedIn: true,
      waitlist: async () => ({ items: [] }),
      visitSummary: async () => ({ completed: 0 }),
      ...api,
    } as ClientApi,
    section: 'visits',
    locale: 'pl',
    t: pl,
    person: { id: 'ey', email: 'ey@example.test', locale: 'pl', receiveVisitSummary: true },
    favoritesVersion: 0,
    onLocale: jest.fn(),
    onAppearance: () => {},
    onDeleteAccount: () => {},
    onBook: jest.fn(),
    onOpenSalon: jest.fn(),
    onSessionEnded: jest.fn(),
    onSignOut: async () => {},
    onVoucherOrder: jest.fn(),
    onBuyVoucher: jest.fn(),
  };
  return {
    show: (visible = true) =>
      act(async () => root.render(createElement(VisitsScreen, { ...props, visible }))),
    unmount: () => act(async () => root.unmount()),
  };
}

function press(label: string) {
  const button = jest
    .mocked(Pressable)
    .mock.calls.findLast(([props]) => props.accessibilityLabel === label);
  if (!button) throw new Error(label);
  return act(async () => button[0].onPress?.({} as GestureResponderEvent));
}

it('shares unfinished reads across tabs and reuses a response received while hidden', async () => {
  const wait = Promise.withResolvers<{ items: ClientAppointment[] }>();
  const appointments = jest.fn<ClientApi['appointments']>((scope) =>
    scope === 'past' ? Promise.resolve({ items: [] }) : wait.promise,
  );
  const screen = mount({ appointments });
  try {
    await screen.show();
    await press('Minione');
    await press(pl.visits.upcoming);
    await screen.show(false);
    await act(async () => wait.resolve({ items: [] }));
    await screen.show();
    expect(appointments.mock.calls).toEqual([['upcoming'], ['past']]);
  } finally {
    await screen.unmount();
  }
});

it.each(['move', 'cancel'])(
  'keeps unchanged cards mounted through a %s and a fresh server snapshot',
  async (action) => {
    let items = Array.from(
      { length: 20 },
      (_, i) =>
        ({
          id: String(i),
          date: '2099-01-01',
          time: '10:00',
          start: '2099-01-01T10:00:00Z',
          end: '2099-01-01T11:00:00Z',
          status: 'confirmed',
          currency: 'PLN',
          service: { name: 'Cut ' + i, priceGrosze: 100 },
          staff: { displayName: 'Ola' },
          salon: { slug: 'salon', name: 'Salon', addressLine: '', city: '' },
        }) as ClientAppointment,
    );
    const appointments = jest.fn<ClientApi['appointments']>(async (scope) => ({
      items: scope === 'past' ? [] : structuredClone(items),
    }));
    const screen = mount({ appointments });
    try {
      await screen.show();
      expect(
        jest.mocked(Pressable).mock.calls.filter(([p]) => p.accessibilityLabel?.includes('Cut ')),
      ).toHaveLength(20);
      jest.mocked(visitRows).mockClear();
      await press('10:00 Cut 5, Salon');
      jest.mocked(Pressable).mockClear();
      const detail = jest.mocked(VisitScreen).mock.calls.at(-1)![0];
      expect(detail.visit.id).toBe('5');
      expect(appointments).toHaveBeenCalledTimes(2);
      expect(visitRows).not.toHaveBeenCalled();
      const updated: ClientAppointment =
        action === 'cancel'
          ? { ...items[5]!, status: 'cancelled' }
          : { ...items[5]!, start: '2099-01-01T12:00:00Z', time: '12:00' };
      items = items.filter((item) => item.id !== '5');
      if (action === 'move') items.push(updated);
      await act(async () => {
        detail.onChanged(updated);
        detail.onBack();
      });
      expect(
        jest
          .mocked(Pressable)
          .mock.calls.flatMap(([p]) => p.accessibilityLabel?.match(/Cut (\d+)/)?.[1] ?? []),
      ).toEqual(action === 'move' ? ['5'] : []);
    } finally {
      await screen.unmount();
    }
  },
);

function listedVisit(end: number) {
  return {
    id: 'one',
    date: '2099-01-01',
    time: '10:00',
    start: new Date(end - 60000).toISOString(),
    end: new Date(end).toISOString(),
    status: 'confirmed',
    service: { name: 'Cut' },
    staff: { id: 'ola', displayName: 'Ola' },
    salon: { name: 'Salon' },
  } as ClientAppointment;
}

function refresh() {
  const props = jest.mocked(RefreshControl).mock.calls.at(-1)![0];
  return act(async () => {
    props.onRefresh?.();
  });
}

it.each([false, true])('refreshes at the end, not the start (pending pull: %s)', async (pull) => {
  const delayed = Promise.withResolvers<{ items: ClientAppointment[] }>();
  let pending = false;
  jest.useFakeTimers();
  const visit = listedVisit(Date.now() + 61000);
  const screen = mount({
    appointments: async (scope) => {
      if (pending && scope === 'upcoming') return delayed.promise;
      const current = Date.now() < Date.parse(visit.end) ? 'upcoming' : 'past';
      return { items: scope === current ? [visit] : [] };
    },
  });
  try {
    await screen.show();
    await act(async () => {
      jest.advanceTimersByTime(60999);
    });
    expect(jest.mocked(visitRows).mock.calls.at(-1)?.[0]).toEqual([visit]);
    if (pull) {
      pending = true;
      await refresh();
      pending = false;
    }
    await act(async () => {
      jest.advanceTimersByTime(1);
      delayed.resolve({ items: [visit] });
    });
    expect(jest.mocked(visitRows).mock.calls.at(-1)?.[0]).toEqual([]);
    await press('Minione');
    expect(jest.mocked(visitRows).mock.calls.at(-1)?.[0]).toEqual([visit]);
  } finally {
    await screen.unmount();
    jest.useRealTimers();
  }
});

it.each(['cancel', 'move'])(
  'refreshing history after a remote %s invalidates the upcoming list',
  async (action) => {
    const visit = listedVisit(Date.now() + 3600000);
    let upcoming = [visit];
    const screen = mount({
      appointments: async (scope) => ({ items: scope === 'past' ? [] : upcoming }),
    });
    try {
      await screen.show();
      await press('Minione');
      upcoming = action === 'cancel' ? [] : [{ ...visit, time: '12:00' }];
      await refresh();
      await press(pl.visits.upcoming);
      expect(jest.mocked(visitRows).mock.calls.at(-1)?.[0]).toEqual(upcoming);
    } finally {
      await screen.unmount();
    }
  },
);

it('shows a remote cancellation in previously opened history after pulling to refresh upcoming', async () => {
  const visit = listedVisit(Date.now() + 3600000);
  const cancelled = { ...visit, status: 'cancelled' as const };
  let changed = false;
  const screen = mount({
    appointments: async (scope) => ({
      items: scope === 'past' ? (changed ? [cancelled] : []) : changed ? [] : [visit],
    }),
  });
  try {
    await screen.show();
    await press('Minione');
    await press(pl.visits.upcoming);
    changed = true;
    await refresh();
    await press('Minione');
    expect(jest.mocked(visitRows).mock.calls.at(-1)?.[0]).toEqual([cancelled]);
  } finally {
    await screen.unmount();
  }
});

it('keeps the list during a stalled pull and ignores its late response after retry', async () => {
  jest.useFakeTimers();
  const visit = listedVisit(Date.now() + 3600000);
  const stalled = Promise.withResolvers<{ items: ClientAppointment[] }>();
  let reads = 0;
  const screen = mount({
    appointments: async (scope) => {
      if (scope === 'past') return { items: [] };
      reads++;
      if (reads === 2) return stalled.promise;
      return { items: reads === 1 ? [visit] : [] };
    },
  });
  try {
    await screen.show();
    await refresh();
    await act(async () => {
      jest.advanceTimersByTime(30000);
    });
    expect(jest.mocked(visitRows).mock.calls.at(-1)?.[0]).toEqual([visit]);
    expect(jest.mocked(RefreshControl).mock.calls.at(-1)?.[0].refreshing).toBe(false);
    await refresh();
    await act(async () => stalled.resolve({ items: [visit] }));
    expect(jest.mocked(visitRows).mock.calls.at(-1)?.[0]).toEqual([]);
  } finally {
    await screen.unmount();
    jest.useRealTimers();
  }
});

it.each(['ios', 'android'] as const)(
  'identifies visits and repeat actions without optional hints on %s',
  async (os) => {
    const platform = jest.replaceProperty(Platform, 'OS', os);
    const items = ['2025-01-03', '2025-01-10'].map((date) => ({
      ...listedVisit(Date.parse(date + 'T11:00:00Z')),
      id: date,
      date,
      status: 'cancelled' as const,
      bookAgain: { slug: 'salon', serviceId: 'cut', staffId: 'ola' },
    }));
    const screen = mount({
      appointments: async (scope) => ({ items: scope === 'past' ? items : [] }),
    });
    try {
      await screen.show();
      await press('Minione');
      const labels = jest.mocked(Pressable).mock.calls.map(([p]) => p.accessibilityLabel);
      for (const { date } of items) {
        const day = formatDay(date, 'pl');
        const matching = labels.filter((label) => label?.includes(day));
        expect(matching).toHaveLength(2);
        expect(matching.some((label) => label?.includes(pl.visits.status.cancelled))).toBe(true);
        expect(matching.some((label) => label?.includes(pl.visits.repeat))).toBe(true);
        for (const label of matching) {
          for (const part of ['Cut', 'Ola', 'Salon', '10:00']) expect(label).toContain(part);
        }
      }
    } finally {
      platform.restore();
      await screen.unmount();
    }
  },
);
