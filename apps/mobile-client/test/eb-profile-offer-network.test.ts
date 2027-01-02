import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ApiError,
  ClientApi,
  setRequestLocale,
  type ClientWaitlistEntry,
  type ClientPerson,
  type ClientDataExport,
} from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { tokenStore } from '../src/storage';
import { saveMyData } from '../src/myData';
import { ProfileSettings } from '../src/screens/ProfileSettings';
import { WaitlistOfferCard } from '../src/screens/WaitlistOfferCard';
import { answerOffer } from '../src/waitlistOffer';

const buttons = new Map<string, () => void>();
let toggle: {
  disabled: boolean;
  value: boolean;
  onValueChange: (value: boolean) => void;
  accessibilityHint?: string;
};
let error: string;
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (s: unknown) => s },
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  Switch: (props: typeof toggle) => {
    toggle = props;
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel: string;
    onPress: () => void;
  }) => {
    buttons.set(accessibilityLabel, onPress);
    return null;
  },
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    buttons.set(label, onPress);
    return null;
  },
  ErrorText: ({ children }: { children: string }) => {
    error = children;
    return null;
  },
}));
vi.mock('../src/storage', () => ({ tokenStore: { get: vi.fn(async () => null), set: vi.fn() } }));
vi.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
vi.mock('../src/screens/profile/ProfileIcon', () => ({ ProfileIcon: () => null }));
vi.mock('../src/myData', () => ({ saveMyData: vi.fn() }));

const t = DICTIONARIES.pl;
const props = { locale: 'pl' as const, t, onSessionEnded: vi.fn() };
const person = {
  id: 'eb',
  email: 'eb@example.test',
  locale: 'pl' as const,
  receiveVisitSummary: true,
};
function client() {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  vi.spyOn(api, 'me').mockResolvedValue(person);
  return api;
}
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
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
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
  buttons.clear();
});
async function profile(api: ClientApi) {
  await act(async () =>
    root.render(
      createElement(ProfileSettings, {
        ...props,
        api,
        onLocale: () => {},
        onAppearance: () => {},
        onDeleteAccount: () => {},
        onSignOut: async () => {},
        busy: new Set<string>(),
        runAction: async (_, action) => action(),
      }),
    ),
  );
}
it.each([true, false])('checks a timed out preference against the server (%s)', async (saved) => {
  const api = client();
  await profile(api);
  vi.mocked(api.me).mockResolvedValue({ ...person, receiveVisitSummary: saved });
  const write = vi.spyOn(api, 'setReceiveVisitSummary').mockReturnValue(new Promise(() => {}));
  await act(async () => {
    toggle.onValueChange(false);
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(write).toHaveBeenCalledOnce();
  expect(api.me).toHaveBeenCalledTimes(2);
  expect(toggle.value).toBe(saved);
  expect(toggle.accessibilityHint).toBe(saved ? t.error.network : undefined);
  if (saved) expect(buttons.has(t.retry)).toBe(true);
});
it('ends the session on 401 during verification', async () => {
  const api = client();
  await profile(api);
  vi.spyOn(api, 'setReceiveVisitSummary').mockRejectedValue(new TypeError());
  vi.mocked(api.me).mockRejectedValue(new ApiError(401, 'expired'));
  await act(async () => toggle.onValueChange(false));
  expect(props.onSessionEnded).toHaveBeenCalledOnce();
});
it('ignores a late profile after changing accounts', async () => {
  const first = client();
  const late = Promise.withResolvers<ClientPerson>();
  vi.mocked(first.me).mockReturnValue(late.promise);
  await profile(first);
  await profile(client());
  await act(async () => late.resolve({ ...person, receiveVisitSummary: false }));
  expect(toggle.value).toBe(true);
});
it.each(['timeout', 'unmount'])('aborts the profile transport on %s', async (reason) => {
  vi.mocked(tokenStore.get).mockResolvedValueOnce('session');
  const read = vi.fn<typeof fetch>().mockReturnValue(new Promise(() => {}));
  vi.stubGlobal('fetch', read);
  await profile(client());
  const signal = read.mock.calls[0]![1]!.signal!;
  expect(signal.aborted).toBe(false);
  await act(async () => {
    if (reason === 'timeout') await vi.advanceTimersByTimeAsync(30000);
    else root.render(null);
  });
  expect(signal.aborted).toBe(true);
});
it('reads the active session if another tab clears storage during the summary request', async () => {
  const api = client();
  vi.mocked(tokenStore.get).mockResolvedValueOnce('session').mockResolvedValueOnce(null);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(person)));
  vi.mocked(api.me).mockResolvedValue({ ...person, receiveVisitSummary: false });
  await profile(api);
  expect(toggle.disabled).toBe(false);
  expect(toggle.value).toBe(false);
  expect(tokenStore.set).not.toHaveBeenCalled();
  expect(props.onSessionEnded).not.toHaveBeenCalled();
});

it.each(['session', 'replacement'])(
  'only clears the expired token on a summary 401 (%s)',
  async (current) => {
    vi.mocked(tokenStore.get).mockResolvedValueOnce('session').mockResolvedValueOnce(current);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({}, { status: 401 })));
    await profile(client());
    expect(props.onSessionEnded).toHaveBeenCalledOnce();
    if (current === 'session') expect(tokenStore.set).toHaveBeenCalledExactlyOnceWith(null);
    else expect(tokenStore.set).not.toHaveBeenCalled();
  },
);

it('keeps the language selected while an older summary response was in flight', async ({
  onTestFinished,
}) => {
  onTestFinished(() => setRequestLocale(person.locale));
  const store = { get: async () => 'session', set: async () => {} };
  const transport = vi.fn<typeof fetch>(async () => Response.json(person));
  const api = new ClientApi('', store, transport);
  await api.restore();
  const late = Promise.withResolvers<Response>();
  vi.mocked(tokenStore.get).mockResolvedValueOnce('session').mockResolvedValueOnce('session');
  vi.stubGlobal('fetch', vi.fn().mockReturnValue(late.promise));
  await profile(api);
  await api.setLocale('uk');
  await act(async () => late.resolve(Response.json({ ...person, receiveVisitSummary: false })));
  expect(toggle.value).toBe(false);
  await api.me();
  expect(transport.mock.lastCall?.[1]?.headers).toMatchObject({ 'accept-language': 'uk' });
});

it('bounds profile loading and allows retry', async () => {
  const api = client();
  vi.mocked(api.me).mockReturnValueOnce(new Promise(() => {}));
  await profile(api);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(toggle.accessibilityHint).toBe(t.error.network);
  await act(async () => buttons.get(t.retry)!());
  expect(toggle.accessibilityHint).toBeUndefined();
  expect(api.me).toHaveBeenCalledTimes(2);
});
it('does not share the previous client’s delayed export after another sign-in', async () => {
  const api = client();
  const session = vi.spyOn(api, 'sessionId', 'get').mockReturnValue(1);
  const late = Promise.withResolvers<ClientDataExport>();
  vi.spyOn(api, 'exportData').mockReturnValueOnce(late.promise);
  await profile(api);
  await act(async () => {
    buttons.get(t.visits.downloadData)!();
  });
  expect(api.exportData).toHaveBeenCalledOnce();
  await act(async () => root.render(null));
  session.mockReturnValue(2);
  await profile(api);
  await act(async () => late.resolve({ exportedAt: '2027-01-15T12:00:00Z' } as ClientDataExport));
  expect(saveMyData).not.toHaveBeenCalled();
});
it('offers a local export retry and saves only the successful response', async () => {
  const api = client();
  const late = Promise.withResolvers<ClientDataExport>();
  const data = { exportedAt: '2027-01-15T12:00:00Z' } as ClientDataExport;
  const read = vi
    .spyOn(api, 'exportData')
    .mockReturnValueOnce(late.promise)
    .mockResolvedValue(data);
  await profile(api);
  await act(async () => {
    buttons.get(t.visits.downloadData)!();
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(error).toBe(t.error.network);
  await act(async () => buttons.get(t.retry)!());
  await act(async () => late.resolve(data));
  expect(read).toHaveBeenCalledTimes(2);
  expect(saveMyData).toHaveBeenCalledExactlyOnceWith(
    JSON.stringify(data, null, 2),
    'my-data-2027-01-15.json',
    t.visits.downloadDataTitle,
  );
});
function offer() {
  return {
    id: 'slot',
    salon: { timezone: 'Europe/Warsaw', slug: 'studio' },
    serviceId: 'cut',
    offer: {
      staffName: 'Ola',
      time: '12:00',
      date: '2027-01-15',
      expiresAt: new Date(Date.now() + 1000).toISOString(),
    },
  } as ClientWaitlistEntry;
}
it('checks a lost confirmation without replaying it or treating disappearance as proof', async () => {
  const api = client();
  const entry = offer();
  const send = vi.spyOn(api, 'respondToOffer').mockRejectedValue(new TypeError('offline'));
  vi.spyOn(api, 'waitlist')
    .mockResolvedValueOnce({ items: [{ ...entry, status: 'booked' }] })
    .mockResolvedValue({ items: [] });
  vi.spyOn(api, 'appointments').mockResolvedValue({ items: [] });
  await expect(answerOffer(api, entry, 'confirm', '')).resolves.toBe('confirm');
  expect(send).toHaveBeenCalledOnce();
  await expect(answerOffer(api, entry, 'confirm', '')).rejects.toThrow('offline');
  expect(api.appointments).toHaveBeenCalledExactlyOnceWith('upcoming');
});
it.each(['expiry', 'unmount'])('ignores a late offer after %s', async (reason) => {
  const api = client();
  const entry = offer();
  const late = Promise.withResolvers<ClientWaitlistEntry>();
  vi.spyOn(api, 'respondToOffer').mockReturnValue(late.promise);
  const onResult = vi.fn();
  await act(async () =>
    root.render(createElement(WaitlistOfferCard, { ...props, api, entry, onResult })),
  );
  await act(async () => buttons.get('Potwierdź')!());
  await act(async () => {
    if (reason === 'expiry') await vi.advanceTimersByTimeAsync(1000);
    else root.render(null);
  });
  await act(async () => late.resolve(entry));
  expect(onResult.mock.calls).toEqual(reason === 'expiry' ? [['offerGone']] : []);
});
