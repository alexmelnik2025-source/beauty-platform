import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientDataExport } from '../src/api';
import { pl } from '../src/locales/pl';
import { saveMyData } from '../src/myData';
import { ProfileSettings } from '../src/screens/ProfileSettings';

const { share } = vi.hoisted(() => ({ share: vi.fn() }));
const buttons = new Map<string, () => Promise<void>>();
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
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

const partial = { exportedAt: '2026-12-30T09:45:00Z', person: { email: '' } } as ClientDataExport;

async function settings() {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  vi.spyOn(api, 'me').mockResolvedValue({
    id: 'q',
    email: 'q@example.test',
    locale: 'pl',
    receiveVisitSummary: true,
  });
  const read = vi.spyOn(api, 'exportData');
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
        onSessionEnded: vi.fn(),
        onSignOut: vi.fn(),
        busy: new Set<string>(),
        runAction: (_, action) => action(),
      }),
    ),
  );

  return { api, read, leave: () => act(async () => root.unmount()) };
}

const label = pl.visits.downloadData;
const retry = pl.retry + ': ' + label;

it('offers a retry after an empty response and a timeout, sharing only the fresh partial export', async () => {
  vi.useFakeTimers();
  const { read, leave } = await settings();
  try {
    let resolveLate!: (value: ClientDataExport) => void;
    const late = new Promise<ClientDataExport>((resolve) => {
      resolveLate = resolve;
    });
    read
      .mockResolvedValueOnce(null as unknown as ClientDataExport)
      .mockReturnValueOnce(late)
      .mockResolvedValueOnce(partial);
    await act(async () => buttons.get(label)!());
    expect(share).not.toHaveBeenCalled();
    await act(async () => {
      const pending = buttons.get(retry)!();
      buttons.clear();
      await vi.advanceTimersByTimeAsync(30000);
      await pending;
    });
    expect(share).not.toHaveBeenCalled();
    await act(async () => buttons.get(retry)!());
    expect(buttons.has(label)).toBe(true);
    await act(async () => resolveLate({ ...partial, exportedAt: '2026-12-29T00:00:00Z' }));
    expect(share).toHaveBeenCalledExactlyOnceWith(
      { message: JSON.stringify(partial, null, 2), title: pl.visits.downloadDataTitle },
      { subject: 'my-data-2026-12-30.json', dialogTitle: pl.visits.downloadDataTitle },
    );
  } finally {
    await leave();
  }
});

it('does not open a share sheet after leaving the profile and switching sessions', async () => {
  const { api, read, leave } = await settings();
  let finish!: (value: ClientDataExport) => void;
  read.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const pending = buttons.get(label)!();
  expect(read).toHaveBeenCalledOnce();
  await leave();
  vi.spyOn(api, 'sessionId', 'get').mockReturnValue(api.sessionId + 1);
  finish(partial);
  await pending;
  expect(share).not.toHaveBeenCalled();
});

it('propagates a native network error and shares the retry without reusing the failed payload', async () => {
  const offline = new TypeError('Network request failed');
  share.mockRejectedValueOnce(offline).mockResolvedValueOnce({ action: 'sharedAction' });
  await expect(saveMyData('{}', 'first.json', label)).rejects.toBe(offline);
  const json = JSON.stringify(partial);
  await saveMyData(json, 'retry.json', label);
  expect(share).toHaveBeenCalledTimes(2);
  expect(share).toHaveBeenLastCalledWith(
    { title: label, message: json },
    { subject: 'retry.json', dialogTitle: label },
  );
});
