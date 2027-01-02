import { type GestureResponderEvent } from 'react-native';
import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ComponentProps, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ClientApi, ClientVoucherOrder } from '../src/api';
import { pl } from '../src/locales/pl';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { Pressable } from '../src/ui';

jest.mock('../src/storage', () => ({ tokenStore: { get: jest.fn() } }));
jest.mock('../src/screens/VisitScreen', () => ({}));
jest.mock('../src/screens/profile/ProfileIcon', () => ({}));
jest.mock('react-native', () => ({
  AppState: { currentState: 'active' },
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
jest.mock('../src/screens/ProfileSettings', () => ({ ProfileSettings: () => null }));
jest.mock('../src/screens/BonusesView', () => ({ BonusesView: jest.fn(() => null) }));
jest.mock('../src/screens/VouchersView', () => ({ VouchersView: jest.fn(() => null) }));
import { VouchersView } from '../src/screens/VouchersView';
import { BonusesView } from '../src/screens/BonusesView';
import { walletWords } from '../src/screens/walletWords';

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.clearAllMocks();
  jest.useRealTimers();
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
    section: 'profile',
    initialWallet: 'vouchers',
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
const order: ClientVoucherOrder = {
  id: 'first',
  salonName: 'Salon',
  number: 4821,
  amountGrosze: 20000,
  currency: 'PLN',
  gift: null,
  status: 'waiting',
  createdDate: '2026-12-27',
  expiresDate: '2027-01-10',
};
const initial = { items: [], orders: [order] };
const tick = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(15000);
  });

it('shows a replacement order even when the waiting count stays the same', async () => {
  jest.useFakeTimers();
  const replacement = { ...order, id: 'second', number: 4822 };
  const vouchers = jest
    .fn<ClientApi['vouchers']>()
    .mockResolvedValueOnce(initial)
    .mockResolvedValue({ items: [], orders: [replacement] });
  const screen = mount({ vouchers });
  try {
    await screen.show();
    await tick();
    expect(jest.mocked(VouchersView).mock.lastCall?.[0].orders).toEqual([replacement]);
  } finally {
    await screen.unmount();
  }
});

it('ignores a payment check that finishes after switching to bonuses', async () => {
  jest.useFakeTimers();
  const check = Promise.withResolvers<typeof initial>();
  const vouchers = jest
    .fn<ClientApi['vouchers']>()
    .mockResolvedValueOnce(initial)
    .mockReturnValueOnce(check.promise)
    .mockResolvedValue({ items: [], orders: [] });
  const screen = mount({ vouchers, loyalty: async () => ({ items: [] }) });
  try {
    await screen.show();
    await tick();
    await press(walletWords.pl.bonuses);
    await act(async () => check.resolve({ items: [], orders: [] }));
    expect(BonusesView).toHaveBeenCalled();
    expect(vouchers).toHaveBeenCalledTimes(2);
  } finally {
    await screen.unmount();
  }
});
