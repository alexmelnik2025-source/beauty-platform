import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ComponentProps, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type ClientWaitlistEntry } from '../src/api';
import { pl } from '../src/locales/pl';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { WaitlistOfferCard } from '../src/screens/WaitlistOfferCard';
import { Button, ErrorText } from '../src/ui';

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
  ErrorText: jest.fn(() => null),
  Button: jest.fn(() => null),
  Heading: () => null,
  LoadingCards: () => null,
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: jest.fn(() => null),
}));
jest.mock('../src/screens/VisitScreen', () => ({
  VisitScreen: jest.fn(() => null),
}));
jest.mock('../src/screens/WaitlistOfferCard', () => ({ WaitlistOfferCard: jest.fn(() => null) }));
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.clearAllMocks();
});

function mount(waitlist: ClientApi['waitlist']) {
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
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  jest.spyOn(api, 'appointments').mockResolvedValue({ items: [] });
  api.waitlist = waitlist;
  const props: ComponentProps<typeof VisitsScreen> = {
    api,
    section: 'visits',
    locale: 'pl',
    t: pl,
    person: { id: 'f017', email: 'f017@example.test', locale: 'pl', receiveVisitSummary: true },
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

  return { root, props };
}

it('removes only the confirmed waiting place when the next visits read fails', async () => {
  const entry = {
    id: 'offer',
    date: '2027-01-15',
    salon: { name: 'Studio', timezone: 'Europe/Warsaw' },
    serviceName: 'Cut',
    status: 'offered',
    offer: { expiresAt: '2027-01-11T08:15:00Z' },
  } as ClientWaitlistEntry;
  const other = {
    ...entry,
    id: 'other',
    serviceName: 'Color',
    status: 'waiting' as const,
    offer: null,
  };
  const waitlist = jest
    .fn<ClientApi['waitlist']>()
    .mockResolvedValueOnce({ items: [entry, other] })
    .mockRejectedValue(new TypeError('offline'));
  const { root, props } = mount(waitlist);
  const leaveLabels = () =>
    jest
      .mocked(Button)
      .mock.calls.filter(([p]) => p.label === pl.waitlist.leave)
      .map(([p]) => p.a11yLabel);
  try {
    await act(async () => root.render(createElement(VisitsScreen, props)));
    expect(leaveLabels()).toContainEqual(expect.stringContaining('Cut'));
    const offer = jest.mocked(WaitlistOfferCard).mock.calls[0]![0];
    jest.mocked(Button).mockClear();
    await act(async () => offer.onResult('confirm'));
    expect(waitlist).toHaveBeenCalledTimes(2);
    expect(ErrorText).toHaveBeenCalled();
    expect(leaveLabels()).toContainEqual(expect.stringContaining('Color'));
    expect(leaveLabels()).not.toContainEqual(expect.stringContaining('Cut'));
  } finally {
    await act(async () => root.unmount());
  }
});
