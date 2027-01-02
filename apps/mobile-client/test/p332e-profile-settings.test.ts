import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientDataExport, type ClientPerson } from '../src/api';
import { saveMyData } from '../src/myData';
import { profileWords } from '../src/screens/profile/words';
import { pl } from '../src/locales/pl';
import { ProfileSettings } from '../src/screens/ProfileSettings';
import { tokenStore } from '../src/storage';

const ended = vi.fn();
let download: () => Promise<void>;
let message: { children: string; nativeID: string };
let describedBy: string | undefined;
let toggle: {
  accessibilityHint?: string;
  accessibilityLabel: string;
  accessibilityState: { busy: boolean };
  value: boolean;
  disabled: boolean;
  onValueChange(value: boolean): Promise<void>;
};
let retry: { onPress(): void; a11yLabel: string };
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: (props: { children: ReactNode; 'aria-describedby'?: string }) => {
    if (props['aria-describedby']) describedBy = props['aria-describedby'];
    return props.children;
  },
  Text: () => null,
  Switch: (props: typeof toggle) => {
    toggle = props;
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: { accessibilityLabel: string; onPress: typeof download }) => {
    if (props.accessibilityLabel === pl.visits.downloadData) download = props.onPress;
    return null;
  },
  ErrorText: (props: typeof message) => {
    message = props;
    return null;
  },
  Button: (props: typeof retry) => {
    retry = props;
    return null;
  },
}));
vi.mock('../src/storage', () => ({ tokenStore: { get: vi.fn() } }));
vi.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
vi.mock('../src/screens/MarketAddress', () => ({ MarketAddress: () => null }));
vi.mock('../src/screens/profile/ProfileIcon', () => ({ ProfileIcon: () => null }));
vi.mock('../src/myData', () => ({ saveMyData: vi.fn() }));

const person = {
  id: 'b',
  email: 'b@example.test',
  locale: 'pl' as const,
  receiveVisitSummary: false,
};
let root: Root;
let api: ClientApi;
beforeEach(() => {
  vi.clearAllMocks();
  describedBy = undefined;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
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
  api = new ClientApi('', tokenStore);
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  vi.spyOn(api, 'me').mockResolvedValue(person);
  vi.mocked(tokenStore.get).mockResolvedValue(null);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function renderSettings() {
  await act(async () =>
    root.render(
      createElement(ProfileSettings, {
        api,
        locale: 'pl',
        t: pl,
        onLocale: vi.fn(),
        onAppearance: () => {},
        onDeleteAccount: () => {},
        onSignOut: vi.fn(),
        onSessionEnded: ended,
        busy: new Set<string>(),
        runAction: (_, action) => action(),
      }),
    ),
  );
}

it.each(['leave', 'replace client'])(
  'does not open a late personal export after %s',
  async (reason) => {
    const late = Promise.withResolvers<ClientDataExport>();
    const read = vi.spyOn(api, 'exportData').mockReturnValue(late.promise);
    await renderSettings();
    const result = download();
    expect(read).toHaveBeenCalledOnce();
    if (reason === 'leave') await act(async () => root.render(null));
    else {
      api = new ClientApi('', tokenStore);
      vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
      vi.spyOn(api, 'me').mockResolvedValue(person);
      await renderSettings();
    }
    await act(async () => {
      late.resolve({ exportedAt: '2026-12-30T09:45:00Z' } as ClientDataExport);
      await result;
    });
    expect(saveMyData).not.toHaveBeenCalled();
  },
);

it('ignores a failed export after closing settings', async () => {
  const late = Promise.withResolvers<ClientDataExport>();
  vi.spyOn(api, 'exportData').mockReturnValue(late.promise);
  await renderSettings();
  const result = download();
  await act(async () => root.render(null));
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(false);
  late.reject(new Error('expired'));
  await result;
  expect(ended).not.toHaveBeenCalled();
});

it.each([null, {}])(
  'links an unconfirmed save (%j) to the switch and retries once on double tap',
  async (reply) => {
    const pending = Promise.withResolvers<ClientPerson>();
    const write = vi
      .spyOn(api, 'setReceiveVisitSummary')
      .mockResolvedValueOnce(reply as ClientPerson)
      .mockReturnValueOnce(pending.promise);
    await renderSettings();
    await act(async () => toggle.onValueChange(true));
    expect(toggle.value).toBe(false);
    expect(toggle.accessibilityLabel).toBe(profileWords.pl.summary);
    expect(message.children).toBeTruthy();
    expect(describedBy).toBeTruthy();
    expect(message.nativeID).toBe(describedBy);
    expect(toggle.accessibilityHint).toBe(message.children);
    expect(retry.a11yLabel).toBe(pl.retry + ': ' + profileWords.pl.summary);
    await act(async () => {
      retry.onPress();
      retry.onPress();
    });
    expect(write.mock.calls).toEqual([[true], [true]]);
    expect(toggle.disabled).toBe(true);
    expect(toggle.accessibilityState.busy).toBe(true);
    await act(async () => pending.resolve({ ...person, receiveVisitSummary: true }));
    expect(toggle.value).toBe(true);
    expect(toggle.disabled).toBe(false);
    expect(toggle.accessibilityHint).toBeUndefined();
  },
);

it('opens one file on double tap and allows the next download', async () => {
  const data = { exportedAt: '2026-12-30T09:45:00Z' } as ClientDataExport;
  const read = vi.spyOn(api, 'exportData').mockResolvedValue(data);
  await renderSettings();
  await act(async () => {
    await Promise.all([download(), download()]);
  });
  expect(read).toHaveBeenCalledOnce();
  expect(saveMyData).toHaveBeenCalledOnce();
  await act(async () => download());
  expect(saveMyData).toHaveBeenCalledTimes(2);
});
