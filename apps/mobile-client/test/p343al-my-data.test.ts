import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientDataExport } from '../src/api';
import { pl } from '../src/locales/pl';
import { ProfileSettings } from '../src/screens/ProfileSettings';

const { share } = vi.hoisted(() => ({ share: vi.fn() }));
const buttons = new Map<string, () => Promise<void>>();
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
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
});

const label = pl.visits.downloadData;
const retry = pl.retry + ': ' + label;

async function settings(response: Response) {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response);
  const store = { get: async () => 'session', set: vi.fn() };
  const api = new ClientApi('', store, request);
  vi.spyOn(api, 'me').mockResolvedValue({
    id: 'al',
    email: 'al@example.test',
    locale: 'pl',
    receiveVisitSummary: true,
  });
  await api.restore();
  const onSessionEnded = vi.fn();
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

  await act(async () =>
    root.render(
      createElement(ProfileSettings, {
        api,
        locale: 'pl',
        t: pl,
        onLocale: vi.fn(),
        onAppearance: () => {},
        onDeleteAccount: () => {},
        onSessionEnded,
        onSignOut: vi.fn(),
        busy: new Set<string>(),
        runAction: (_, action) => action(),
      }),
    ),
  );

  return { api, request, store, onSessionEnded, leave: () => act(async () => root.unmount()) };
}

it.each(['truncated JSON', 'network disconnect'])(
  'retries after %s without sharing partial data or losing the session',
  async (failure) => {
    const partial = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode('{"exportedAt":"2026-12-30T12:00:00Z","person":{"email":"old'),
          );
        },
        pull(controller) {
          // The reader has consumed the first chunk and needs the rest of the file.
          if (failure === 'network disconnect')
            controller.error(new TypeError('Network request failed'));
          else controller.close();
        },
      }),
    );
    const { api, request, store, onSessionEnded, leave } = await settings(partial);
    try {
      await act(async () => buttons.get(label)!());
      expect(partial.bodyUsed).toBe(true);
      expect(share).not.toHaveBeenCalled();
      expect(api.signedIn).toBe(true);
      expect(store.set).not.toHaveBeenCalled();
      expect(onSessionEnded).not.toHaveBeenCalled();

      const fresh = {
        exportedAt: '2026-12-31T08:20:00Z',
        person: {
          email: 'al@example.test',
          birthday: null,
          locale: 'pl',
          createdAt: '2026-01-01T00:00:00Z',
        },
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
      request.mockResolvedValueOnce(new Response(JSON.stringify(fresh)));
      const repeat = buttons.get(retry)!;
      buttons.clear();
      await act(async () => repeat());
      expect(request).toHaveBeenCalledTimes(2);
      for (const [url, init] of request.mock.calls) {
        expect(url).toBe('/v1/client/export');
        expect(init).toMatchObject({ method: 'GET', headers: { authorization: 'Bearer session' } });
      }
      expect(share).toHaveBeenCalledExactlyOnceWith(
        { message: JSON.stringify(fresh, null, 2), title: pl.visits.downloadDataTitle },
        { subject: 'my-data-2026-12-31.json', dialogTitle: pl.visits.downloadDataTitle },
      );
      expect(buttons.has(label)).toBe(true);
      expect(buttons.has(retry)).toBe(false);
    } finally {
      await leave();
    }
  },
);

it('ends the session instead of offering a retry when a 401 export body is interrupted', async () => {
  const response = new Response('{"error":', { status: 401 });
  const { api, store, onSessionEnded, leave } = await settings(response);
  try {
    await act(async () => buttons.get(label)!());
    expect(response.bodyUsed).toBe(true);
    expect(api.signedIn).toBe(false);
    expect(store.set).toHaveBeenCalledExactlyOnceWith(null);
    expect(onSessionEnded).toHaveBeenCalledOnce();
    expect(buttons.has(retry)).toBe(false);
    expect(share).not.toHaveBeenCalled();
  } finally {
    await leave();
  }
});
