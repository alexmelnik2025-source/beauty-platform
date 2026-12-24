import type { GestureResponderEvent } from 'react-native';
import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ComponentProps, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ClientApi, ClientAppointment } from '../src/api';
import { pl } from '../src/locales/pl';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { VisitScreen, visitDrink } from '../src/screens/VisitScreen';
import { Pressable } from '../src/ui';
import { visitRows } from '../src/screens/visitRows';

jest.mock('../src/screens/profile/ProfileIcon', () => ({}));
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: () => null,
  Heading: () => null,
  LoadingCards: () => null,
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: jest.fn(() => null),
}));
jest.mock('../src/screens/VisitScreen', () => ({
  VisitScreen: jest.fn(() => null),
  visitDrink: jest.fn(),
}));
jest.mock('../src/screens/VisitProductsCard', () => ({ VisitProductsCard: () => null }));
jest.mock('../src/screens/VoucherCheck', () => ({ VoucherCheck: () => null }));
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
    onBook: jest.fn(),
    onOpenSalon: jest.fn(),
    onSessionEnded: jest.fn(),
    onSignOut: async () => {},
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
      expect(visitDrink).toHaveBeenCalledTimes(20);
      jest.mocked(visitDrink).mockClear();
      jest.mocked(visitRows).mockClear();
      await press('10:00 Cut 5, Salon');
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
      expect(jest.mocked(visitDrink).mock.calls.map(([visit]) => visit.id)).toEqual(
        action === 'move' ? ['5'] : [],
      );
    } finally {
      await screen.unmount();
    }
  },
);
