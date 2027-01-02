import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import { DICTIONARIES } from '../src/i18n';
import { OfflineError } from '../src/network';
import type { SalonChoice } from '../src/screens/SalonsScreen';

const api = vi.hoisted(() => ({
  signedIn: false,
  restore: vi.fn(),
  setRequestLocale: vi.fn(),
  me: vi.fn(),
  locations: vi.fn(),
  permissions: vi.fn(),
}));
const screen = vi.hoisted(() => ({
  loading: vi.fn((_props: unknown) => null),
  signIn: vi.fn((_props: { locale: string; onSignedIn(): Promise<void> }) => null),
  picker: vi.fn((_props: { choices: SalonChoice[]; onChoose(choice: SalonChoice): void }) => null),
  day: vi.fn((_props: { salon: SalonChoice; onChangeSalon(): void }) => null),
  retry: vi.fn((_props: { accessibilityLabel: string; onPress(): Promise<void> }) => null),
  drafts: vi.fn(),
  readLocale: vi.fn(),
  stateChange: vi.fn(),
}));

function container({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: object) => styles },
  ActivityIndicator: screen.loading,
  KeyboardAvoidingView: container,
  View: container,
  Text: () => null,
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      screen.stateChange.mockImplementation(listener);
      return { remove: vi.fn() };
    },
  },
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: container,
  SafeAreaProvider: container,
}));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('../src/api', () => ({
  ApiError: class extends Error {},
  BusinessApi: class {
    constructor() {
      return api;
    }
  },
}));
vi.mock('../src/storage', () => ({
  readLocale: screen.readLocale,
  tokenStore: {},
  readOpenTheme: () => 'Classic',
  readTheme: async () => 'Classic',
  saveOpenTheme: async () => true,
}));
vi.mock('../src/ui', async () => ({
  BusinessNetworkContext: (await import('react')).createContext(null),
  colors: {},
  Pressable: screen.retry,
  ErrorText: () => null,
  Button: () => null,
}));
vi.mock('../src/formDrafts', () => ({
  restoreSalonDrafts: async (_user: string, org: string, location: string) => ({ org, location }),
  FormDrafts: ({ store, children }: { store: unknown; children: ReactNode }) => {
    screen.drafts(store);
    return children;
  },
}));
vi.mock('../src/calendarNavigation', () => ({ CalendarNavigation: container }));
vi.mock('../src/screens/SettleGate', () => ({ SettleGate: container }));
vi.mock('../src/screens/NewSalonScreen', () => ({ clearCompletedSalons: vi.fn() }));
vi.mock('../src/screens/SignInScreen', () => ({ SignInScreen: screen.signIn }));
vi.mock('../src/screens/SalonsScreen', () => ({ SalonsScreen: screen.picker }));
vi.mock('../src/screens/DayScreen', () => ({ DayScreen: screen.day }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
let browser: EventTarget;
const owner = { id: 'a', role: 'owner' };
const profile = { user: { id: 'user' }, organizations: [owner] };
beforeEach(() => {
  vi.resetAllMocks();
  browser = Object.assign(new EventTarget(), { HTMLIFrameElement: class {} });
  vi.stubGlobal('window', browser);
  vi.stubGlobal('__DEV__', false);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  screen.readLocale.mockResolvedValue('uk');
  api.signedIn = false;
  api.restore.mockImplementation(async () => {
    api.signedIn = true;
    return true;
  });
  api.me.mockResolvedValue(profile);
  api.locations.mockResolvedValue([{ id: 'one', currency: 'PLN' }]);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
async function launch() {
  await act(async () => root.render(createElement(App)));
}

it('opens sign-in in the saved language on first launch and loads the salon only after login', async () => {
  api.restore.mockResolvedValueOnce(false);
  await launch();
  expect(screen.loading.mock.calls[0]![0]).toEqual(
    expect.objectContaining({
      accessibilityLabel: DICTIONARIES.pl.loading,
      accessibilityState: { busy: true },
    }),
  );
  expect(api.setRequestLocale).toHaveBeenCalledBefore(api.restore);
  expect(api.me).not.toHaveBeenCalled();
  const login = screen.signIn.mock.lastCall![0];
  expect(login.locale).toBe('uk');
  api.signedIn = true;
  await act(login.onSignedIn);
  expect(api.restore).toHaveBeenCalledTimes(1);
  expect(screen.day.mock.lastCall![0]).toMatchObject({
    salon: { locationId: 'one' },
    canChangeSalon: false,
  });
});

it('returns to sign-in when access expires halfway through loading the salons', async () => {
  api.me.mockResolvedValueOnce({ ...profile, organizations: [owner, { id: 'b', role: 'staff' }] });
  api.locations.mockResolvedValueOnce([{ id: 'one' }]).mockImplementationOnce(async () => {
    api.signedIn = false;
    throw new Error('Session expired');
  });
  await launch();
  expect(api.locations).toHaveBeenLastCalledWith('b');
  expect(screen.signIn).toHaveBeenCalled();
  expect(screen.picker).not.toHaveBeenCalled();
  expect(screen.day).not.toHaveBeenCalled();
});

it('switches drafts and ignores a late permissions response from the previous salon', async () => {
  api.me.mockResolvedValueOnce({ ...profile, organizations: [owner, { id: 'b', role: 'staff' }] });
  await launch();
  const picker = screen.picker.mock.lastCall![0];
  act(() => picker.onChoose(picker.choices[0]!));
  expect(screen.drafts).toHaveBeenLastCalledWith({ org: 'a', location: 'one' });
  const pending = Promise.withResolvers<unknown>();
  api.permissions.mockReturnValueOnce(pending.promise);
  act(() => {
    screen.stateChange('active');
  });
  const [org, signal] = api.permissions.mock.lastCall!;
  expect(org).toBe('a');
  act(() => screen.day.mock.lastCall![0].onChangeSalon());
  expect(signal.aborted).toBe(true);
  const reopened = screen.picker.mock.lastCall![0];
  act(() => reopened.onChoose(reopened.choices[1]!));
  await act(async () => pending.resolve({ me: { role: 'manager' } }));
  expect(screen.day.mock.lastCall![0].salon).toMatchObject({ orgId: 'b', role: 'staff' });
  expect(screen.drafts).toHaveBeenLastCalledWith({ org: 'b', location: 'one' });
});

it('shares one restore between the offline banner and reconnect and stops listening on success', async () => {
  api.restore.mockRejectedValueOnce(new OfflineError());
  await launch();
  expect(screen.signIn).not.toHaveBeenCalled();
  const retry = screen.retry.mock.lastCall![0];
  expect(retry.accessibilityLabel).toBe(DICTIONARIES.uk.offline.retry);
  await act(async () => {
    browser.dispatchEvent(new Event('online'));
    expect(api.restore).toHaveBeenCalledTimes(2);
    const first = retry.onPress();
    expect(retry.onPress()).toBe(first);
    await first;
  });
  expect(api.restore).toHaveBeenCalledTimes(2);
  expect(screen.day).toHaveBeenCalled();
  await act(async () => {
    browser.dispatchEvent(new Event('online'));
  });
  expect(api.me).toHaveBeenCalledTimes(1);
});

it('does not restore a session if the language arrives after unmount', async () => {
  const language = Promise.withResolvers<string>();
  screen.readLocale.mockReturnValueOnce(language.promise);
  await launch();
  act(() => root.render(null));
  await act(async () => language.resolve('uk'));
  expect(api.restore).not.toHaveBeenCalled();
});
