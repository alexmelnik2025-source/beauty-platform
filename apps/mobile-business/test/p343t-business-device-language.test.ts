import { act, createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import { DICTIONARIES, LANGUAGE_NAMES } from '../src/i18n';
import { LanguagePicker } from '../src/screens/LanguagePicker';

const device = new Map<string, string>();
const requestLocale = vi.fn();
const choices = new Map<string, () => void>();
let button: { a11yLabel: string; onPress: () => void };

vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => device.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    device.set(key, value);
  },
}));
vi.mock('../src/api', () => ({
  ApiError: class extends Error {},
  BusinessApi: class {
    signedIn = true;
    setRequestLocale = requestLocale;
    async me() {
      return { user: { id: 'master' }, organizations: [{ id: 'org', role: 'staff' }] };
    }
    async locations() {
      return [{ id: 'salon' }];
    }
  },
}));

function Wrapper({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Platform: { OS: 'ios' },
  View: Wrapper,
  KeyboardAvoidingView: Wrapper,
  Text: () => null,
  ActivityIndicator: () => null,
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: Wrapper,
  SafeAreaView: Wrapper,
}));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('../src/network', async () => ({
  ...(await vi.importActual<object>('../src/network')),
  watchConnection: vi.fn(),
}));
vi.mock('../src/OfflineBanner', () => ({ OfflineBanner: () => null }));
vi.mock('../src/formDrafts', () => ({ FormDrafts: Wrapper, restoreSalonDrafts: async () => ({}) }));
vi.mock('../src/calendarNavigation', () => ({ CalendarNavigation: Wrapper }));
vi.mock('../src/screens/SettleGate', () => ({ SettleGate: Wrapper }));
vi.mock('../src/screens/NewSalonScreen', () => ({ clearCompletedSalons: vi.fn() }));
vi.mock('../src/screens/SalonsScreen', () => ({}));
vi.mock('../src/screens/SignInScreen', () => ({}));
// Keep the real picker and App callbacks, omitting the unrelated calendar and menu.
vi.mock('../src/screens/DayScreen', () => ({
  DayScreen: (props: React.ComponentProps<typeof LanguagePicker>) =>
    createElement(LanguagePicker, props),
}));
vi.mock('../src/ui', async () => ({
  BusinessNetworkContext: (await import('react')).createContext(null),
  colors: {},
  Button: (props: typeof button) => {
    button = props;
    return null;
  },
  Pressable: ({
    accessibilityLanguage,
    onPress,
  }: {
    accessibilityLanguage: string;
    onPress: () => void;
  }) => {
    choices.set(accessibilityLanguage, onPress);
    return null;
  },
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  requestLocale.mockClear();
  choices.clear();
  device.clear();
});

it.each([
  ['zz-ZZ', 'uk'],
  ['uk-UA', 'ru'],
  ['ru-BY', 'en'],
  ['pl-PL', 'uk'],
  ['en-GB', 'ru'],
] as const)('starts in Polish on %s and keeps the staff selection %s', async (phone, selected) => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const options = new Intl.DateTimeFormat().resolvedOptions();
  const locale = vi
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ ...options, locale: phone });
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  async function launch(key: string) {
    await act(async () => root.render(createElement(App, { key })));
  }
  function check(language: keyof typeof DICTIONARIES) {
    expect(button.a11yLabel).toBe(
      `${DICTIONARIES[language].language}: ${LANGUAGE_NAMES[language]}`,
    );
    expect(requestLocale).toHaveBeenLastCalledWith(language);
  }
  await launch('first');
  check('pl');
  await act(async () => button.onPress());
  await act(async () => choices.get(selected)!());
  check(selected);
  expect(device.get('beauty.business.locale')).toBe(selected);

  locale.mockReturnValue({ ...options, locale: 'pl-PL' });
  requestLocale.mockClear();
  await launch('restart');
  check(selected);
});
