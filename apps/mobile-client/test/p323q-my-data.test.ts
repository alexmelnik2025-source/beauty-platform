import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientDataExport } from '../src/api';
import { pl } from '../src/locales/pl';
import { saveMyData } from '../src/myData';
import { ProfileSettings } from '../src/screens/ProfileSettings';

const { share, Platform } = vi.hoisted(() => ({ share: vi.fn(), Platform: { OS: 'ios' } }));
const buttons = new Map<string, () => Promise<void>>();
vi.mock('react-native', () => ({
  Platform,
  Share: { share },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  Switch: () => null,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  switchTouchTarget: {},
  Button: () => null,
  ErrorText: () => null,
  Pressable: (props: { accessibilityLabel: string; onPress: () => Promise<void> }) => {
    buttons.set(props.accessibilityLabel, props.onPress);
    return null;
  },
}));
vi.mock('../src/storage', () => ({ tokenStore: { get: async () => null } }));
vi.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
vi.mock('../src/screens/MarketAddress', () => ({ MarketAddress: () => null }));
vi.mock('../src/screens/profile/ProfileIcon', () => ({ ProfileIcon: () => null }));

afterEach(() => {
  buttons.clear();
  share.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const data = {
  exportedAt: '2026-12-29T01:15:00Z',
  person: { email: '', birthday: null, locale: 'pl', createdAt: '2026-01-01T00:00:00Z' },
  market: { country: 'PL', address: null },
  salons: [],
  vouchers: [],
  voucherOrders: [],
  favorites: [],
  favoriteSpecialists: [],
  searchAlerts: [],
  basket: [],
  orders: [],
  bookingBans: [],
  sessions: [],
} satisfies ClientDataExport;

it.each(['missing date', 'network failure'])('shares only the retry after %s', async (failure) => {
  Platform.OS = 'ios';
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  vi.spyOn(api, 'me').mockResolvedValue({
    id: 'q',
    email: 'q@example.test',
    locale: 'pl',
    receiveVisitSummary: true,
  });
  const read = vi.spyOn(api, 'exportData');
  if (failure === 'missing date')
    read.mockResolvedValueOnce({ ...data, exportedAt: undefined } as unknown as ClientDataExport);
  else read.mockRejectedValueOnce(new TypeError('Network request failed'));
  read.mockResolvedValueOnce(data);

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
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
  try {
    await act(async () =>
      root.render(
        createElement(ProfileSettings, {
          api,
          locale: 'pl',
          t: pl,
          onLocale: vi.fn(),
          onAppearance: () => {},
          onDeleteAccount: () => {},
          onSessionEnded: vi.fn(),
          onSignOut: vi.fn(),
          busy: new Set<string>(),
          runAction: (_, action) => action(),
        }),
      ),
    );
    const label = pl.visits.downloadData;
    await act(async () => buttons.get(label)!());
    expect(share).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledOnce();
    const retry = buttons.get(pl.retry + ': ' + label)!;
    buttons.clear();
    await act(async () => retry());
    expect(buttons.has(label)).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
    expect(share).toHaveBeenCalledExactlyOnceWith(
      { title: pl.visits.downloadDataTitle, message: JSON.stringify(data, null, 2) },
      { subject: 'my-data-2026-12-29.json', dialogTitle: pl.visits.downloadDataTitle },
    );
  } finally {
    await act(async () => root.unmount());
  }
});

it('downloads a fresh partial export after a failed browser save and releases both URLs', async () => {
  Platform.OS = 'web';
  vi.useFakeTimers();
  const link = () => ({ href: '', download: '', click: vi.fn(), remove: vi.fn() });
  const first = link();
  const second = link();
  const offline = new TypeError('Network request failed');
  first.click.mockImplementationOnce(() => {
    throw offline;
  });
  vi.stubGlobal('document', {
    createElement: vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second),
    body: { append: vi.fn() },
  });
  const create = vi
    .spyOn(URL, 'createObjectURL')
    .mockReturnValueOnce('blob:first')
    .mockReturnValueOnce('blob:retry');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  await expect(saveMyData(JSON.stringify(data), 'first.json', 'Export')).rejects.toBe(offline);
  expect(first.remove).toHaveBeenCalledOnce();
  const partial = JSON.stringify({ person: { name: 'Łucja', phone: '' }, salons: [] });
  await saveMyData(partial, 'retry.json', 'Export');
  expect(await (create.mock.calls[1]![0] as Blob).text()).toBe(partial);
  expect(second).toMatchObject({ href: 'blob:retry', download: 'retry.json' });
  expect(second.click).toHaveBeenCalledOnce();
  expect(second.remove).toHaveBeenCalledOnce();
  vi.runAllTimers();
  expect(revoke.mock.calls).toEqual([['blob:first'], ['blob:retry']]);
});
