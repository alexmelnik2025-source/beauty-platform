import { act, createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi, TillClose } from '../src/api';
import { pl } from '../src/locales/pl';

let open: () => void;
let save: () => Promise<void>;
let cash: (text: string) => void;
let terminal: (text: string) => void;
const childrenOnly = ({ children }: { children: ReactNode }) => children;
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  Text: () => null,
  View: childrenOnly,
}));
vi.mock('../src/screens/DaySummaryScreen', () => ({
  DayCloseButton: ({ onPress }: { onPress: typeof open }) => {
    open = onPress;
    return null;
  },
}));
vi.mock('../src/ui', async () => ({
  BusinessNetworkContext: (await import('react')).createContext(null),
  colors: {},
  Button: () => null,
  Disclosure: () => null,
  ErrorText: () => null,
  Pressable: () => null,
}));
vi.mock('../src/FormScrollView', () => ({
  FormView: childrenOnly,
  FormButton: ({ onPress }: { onPress: typeof save }) => {
    save = onPress;
    return null;
  },
}));
vi.mock('../src/formFields', () => ({
  FormField: ({
    accessibilityLabel,
    onChangeText,
  }: {
    accessibilityLabel: string;
    onChangeText: typeof cash;
  }) => {
    if (accessibilityLabel.startsWith(pl.tillCheck.card)) terminal = onChangeText;
    else if (accessibilityLabel !== pl.day.tillNote) cash = onChangeText;
    return null;
  },
}));

const { TillCloseSection } = await import('../src/screens/TillCloseSection');
type Root = { render(node: ReactNode): void; unmount(): void };
const { createRoot } = await vi.importActual<{ createRoot(container: object): Root }>(
  'react-dom/client',
);

it('writes the terminal and cash only once for two presses before the next render', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  const root = createRoot({
    nodeType: 1,
    tagName: 'DIV',
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  const date = '2026-12-28';
  const view = {
    date,
    currency: 'PLN',
    movements: [],
    visitsCashGrosze: 0,
    vouchersCashGrosze: 0,
    otherPayments: [],
    close: null,
  } as unknown as TillClose;
  const setTillCheckCard = vi.fn(async () => ({ date, card: { countedGrosze: 0 } }));
  const authed = vi.fn(async () => view);
  const api = {
    tillClose: async () => view,
    tillCheck: async () => ({ date, card: { countedGrosze: 100 } }),
    setTillCheckCard,
    authed,
  } as unknown as BusinessApi;
  try {
    await act(async () =>
      root.render(
        createElement(TillCloseSection, {
          api,
          t: pl,
          locale: 'pl',
          date,
          timeZone: 'Europe/Warsaw',
          reloads: 0,
          salon: {
            orgId: 'o',
            orgName: 'Salon',
            locationId: 'l',
            locationName: 'Salon',
            role: 'owner',
            city: 'Warsaw',
            currency: 'PLN',
          },
        }),
      ),
    );
    await act(async () => open());
    act(() => {
      cash('12,34');
      terminal('0');
    });
    await act(async () => {
      await Promise.all([save(), save()]);
    });
    expect(setTillCheckCard).toHaveBeenCalledExactlyOnceWith('o', 'l', date, 0);
    expect(authed).toHaveBeenCalledExactlyOnceWith(
      'PUT',
      '/v1/organizations/o/locations/l/reports/till-close',
      {
        date,
        countedCashGrosze: 1234,
        note: null,
        nonCashChecked: undefined,
        expectedClosedAt: null,
      },
    );
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
