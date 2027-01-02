import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import type { BusinessApi } from '../src/api';

const phone = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
const screen = vi.hoisted(() => ({
  loading: vi.fn((_props: unknown) => 'loading'),
  signIn: vi.fn((_props: { failedLogout?: boolean }) => 'sign-in'),
  day: vi.fn((_props: { api: BusinessApi; onSignOut(): Promise<void> }) => 'day'),
  retry: vi.fn((_props: { onPress?: () => void; disabled?: boolean }) => null),
  again: vi.fn((_props: { onPress: () => void }) => null),
}));
const container = vi.hoisted(
  () =>
    ({ children }: { children: ReactNode }) =>
      children,
);
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: object) => styles },
  ActivityIndicator: (props: object) => (screen.loading(props), null),
  KeyboardAvoidingView: container,
  View: container,
  Text: () => null,
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: container,
  SafeAreaProvider: container,
}));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('../src/storage', () => ({
  readLocale: async () => 'pl',
  tokenStore: phone,
  readOpenTheme: () => 'Classic',
  readTheme: async () => 'Classic',
  saveOpenTheme: async () => true,
}));
vi.mock('../src/ui', async () => ({
  BusinessNetworkContext: (await import('react')).createContext(null),
  colors: {},
  Pressable: screen.retry,
  ErrorText: () => null,
  Button: screen.again,
}));
vi.mock('../src/formDrafts', () => ({
  restoreSalonDrafts: async () => ({ discard: async () => {} }),
  FormDrafts: container,
}));
vi.mock('../src/calendarNavigation', () => ({ CalendarNavigation: container }));
vi.mock('../src/screens/SettleGate', () => ({ SettleGate: container }));
vi.mock('../src/screens/NewSalonScreen', () => ({ clearCompletedSalons: async () => {} }));
vi.mock('../src/screens/SignInScreen', () => ({
  SignInScreen: (props: object) => (screen.signIn(props), null),
}));
vi.mock('../src/screens/SalonsScreen', () => ({ SalonsScreen: () => null }));
vi.mock('../src/screens/DayScreen', () => ({
  DayScreen: (props: { api: BusinessApi; onSignOut(): Promise<void> }) => (screen.day(props), null),
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
/** Paths the server accepts but does not answer. */
let stalled: Map<string, (response: Response) => void>;
let calls: string[];
const answers: Record<string, () => Response> = {
  '/v1/auth/refresh': () => Response.json({ accessToken: 'access', refreshToken: 'next' }),
  '/v1/me': () => Response.json({ user: { id: 'u' }, organizations: [{ id: 'o', role: 'owner' }] }),
  '/v1/organizations/o/locations': () => Response.json([{ id: 'l', currency: 'PLN' }]),
  '/v1/auth/logout': () => new Response(null, { status: 204 }),
};
function stall(path: string) {
  stalled.set(path, () => {});
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stalled = new Map();
  calls = [];
  phone.get.mockResolvedValue('saved');
  phone.set.mockResolvedValue(undefined);
  vi.stubGlobal('fetch', (url: string) => {
    const path = '/v1/' + url.split('/v1/')[1]!;
    calls.push(path);
    if (!stalled.has(path)) return Promise.resolve(answers[path]!());
    return new Promise<Response>((resolve) => stalled.set(path, resolve));
  });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }));
  vi.stubGlobal('__DEV__', false);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const launch = () => act(async () => root.render(createElement(App)));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function retry() {
  const press = screen.retry.mock.lastCall![0].onPress!;
  await act(async () => void press());
}

it.each(['/v1/auth/refresh', '/v1/me', '/v1/organizations/o/locations'])(
  'waits 20 seconds for %s, then offers a retry instead of an endless spinner',
  async (path) => {
    stall(path);
    await launch();
    await wait(20_000);
    expect(screen.retry).not.toHaveBeenCalled();
    expect(screen.loading).toHaveBeenCalled();
    await wait(10_000);
    expect(screen.retry).toHaveBeenCalled();
    expect(screen.day).not.toHaveBeenCalled();
    const answer = stalled.get(path)!;
    stalled.delete(path);
    await retry();
    // A second renewal with the same token would end the session on the server.
    if (path.endsWith('/refresh')) await act(async () => answer(answers[path]!()));
    expect(calls.filter((call) => call === '/v1/auth/refresh')).toHaveLength(1);
    expect(screen.day).toHaveBeenCalled();
  },
);

it('leaves the salon after signing out even if the server never answers', async () => {
  await launch();
  stall('/v1/auth/logout');
  const { onSignOut } = screen.day.mock.lastCall![0];
  await act(async () => void onSignOut());
  expect(phone.set).toHaveBeenLastCalledWith(null);
  await wait(30_000);
  expect(screen.signIn).toHaveBeenCalled();
  expect(screen.signIn.mock.lastCall![0].failedLogout).toBe(false);
});

it('J097: offers a retry, then sign-in, when the phone storage cannot be read', async () => {
  phone.get.mockRejectedValue(new Error('Could not decrypt'));
  await launch();
  expect(screen.signIn).not.toHaveBeenCalled();
  const again = screen.again.mock.lastCall![0];
  await act(async () => again.onPress());
  expect(screen.signIn).toHaveBeenCalled();
  expect(calls).toEqual([]);
});
