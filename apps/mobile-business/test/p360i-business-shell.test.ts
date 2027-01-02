import { act, createElement, type ReactNode } from 'react';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import { businessMenuAccess, businessMenuSections } from '../src/businessMenu';
import { BusinessTabPager, type MainTab } from '../src/BusinessTabPager';
import { pl } from '../src/locales/pl';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { usePagerDrag, type PagerProps } from '../src/usePagerDrag';
import { lookWords } from '../src/locales/lookWords';

const { permissions, subscribe, day } = vi.hoisted(() => ({
  permissions: vi.fn<(org: string, signal: AbortSignal) => Promise<unknown>>(),
  subscribe: vi.fn((_event: string, _listener: (state: string) => void) => ({ remove: vi.fn() })),
  day: vi.fn((_props: { salon: SalonChoice }) => null),
}));

function wrapper({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  AppState: { addEventListener: subscribe },
  StyleSheet: { create: (styles: object) => styles },
  ActivityIndicator: () => null,
  View: wrapper,
  KeyboardAvoidingView: wrapper,
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: wrapper,
  SafeAreaProvider: wrapper,
}));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('../src/api', () => ({
  ApiError: class extends Error {},
  BusinessApi: class {
    signedIn = true;
    permissions = permissions;
    setRequestLocale() {}
    async me() {
      return { user: { id: 'user' }, organizations: [{ id: 'salon', role: 'owner' }] };
    }
    async locations() {
      return [{ id: 'location', currency: 'PLN' }];
    }
  },
}));
vi.mock('../src/storage', () => ({
  readLocale: async () => 'pl',
  readOpenTheme: () => 'Classic',
  readTheme: async () => 'Classic',
  saveOpenTheme: async () => undefined,
  tokenStore: {},
}));
vi.mock('../src/ui', async () => ({
  BusinessNetworkContext: (await import('react')).createContext(null),
  colors: {},
}));
vi.mock('../src/OfflineBanner', () => ({ OfflineBanner: () => null }));
vi.mock('../src/formDrafts', () => ({ restoreSalonDrafts: async () => ({}), FormDrafts: wrapper }));
vi.mock('../src/calendarNavigation', () => ({ CalendarNavigation: wrapper }));
vi.mock('../src/screens/SettleGate', () => ({ SettleGate: wrapper }));
vi.mock('../src/screens/NewSalonScreen', () => ({ clearCompletedSalons: vi.fn() }));
vi.mock('../src/screens/SignInScreen', () => ({ SignInScreen: () => null }));
vi.mock('../src/screens/SalonsScreen', () => ({ SalonsScreen: () => null }));
vi.mock('../src/screens/DayScreen', () => ({ DayScreen: day }));

let reduced: boolean;
let drag: ReturnType<typeof usePagerDrag>;
let surface: PagerProps;
vi.mock('../src/useReducedMotion', () => ({ useReducedMotion: () => reduced }));
vi.mock('../src/PagerSurface', () => ({
  PagerSurface(props: PagerProps) {
    surface = props;
    drag = usePagerDrag(props);
    return null;
  },
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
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
  vi.clearAllMocks();
});

it('drops owner shortcuts on resume and keeps the new refresh pending when the aborted one settles', async () => {
  const stale = Promise.withResolvers<unknown>();
  const fresh = Promise.withResolvers<unknown>();
  permissions.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
  await act(async () => root.render(createElement(App)));
  const role = () => day.mock.lastCall![0].salon.role;
  const rows = () =>
    businessMenuSections(pl, businessMenuAccess(role()), true, lookWords.pl)
      .flat()
      .map((row) => row.id);
  expect(rows()).toContain('history');
  const change = subscribe.mock.lastCall![1];
  change('active');
  const first = permissions.mock.calls[0]![1];
  change('background');
  expect(first.aborted).toBe(true);
  change('active');
  const second = permissions.mock.calls[1]![1];
  await act(async () => stale.resolve({ me: { role: 'manager', permissions: {} } }));
  expect(role()).toBe('owner');
  change('active');
  expect(permissions).toHaveBeenCalledTimes(2);
  expect(second.aborted).toBe(false);
  await act(async () => fresh.resolve({ me: { role: 'unknown', permissions: {} } }));
  expect(role()).toBe('unknown');
  // The colours of one's own app are not a right of the salon.
  expect(rows()).toEqual(['look']);
  expect(subscribe.mock.results[0]!.value.remove).toHaveBeenCalledOnce();
});

it('keeps only explicitly granted rows for an unknown role even with a staff profile', () => {
  const access = businessMenuAccess('unknown' as SalonChoice['role'], {
    manageServices: true,
    viewOwnEarnings: true,
  });
  expect(
    businessMenuSections(pl, access, true, lookWords.pl).map((section) =>
      section.map((row) => row.id),
    ),
  ).toEqual([['services', 'look'], ['reports']]);
});

function swipe(dx: number) {
  const target = { contains: () => true };
  const touch = (pageX: number, released = false) =>
    ({
      target,
      currentTarget: target,
      nativeEvent: { pageX, pageY: 40, touches: released ? [] : [{}] },
    }) as unknown as GestureResponderEvent;
  drag.onStartShouldSetResponderCapture(touch(160));
  expect(drag.onMoveShouldSetResponderCapture(touch(160 + dx))).toBe(true);
  drag.onResponderRelease(touch(160 + dx, true));
}

it.each([false, true])(
  'coalesces repeated flicks but accepts an immediate direction change (reduced = %s)',
  (motion) => {
    reduced = motion;
    const select = vi.fn();
    const render = (selected: MainTab, ids: MainTab[]) => {
      act(() =>
        root.render(
          createElement(BusinessTabPager, {
            tabs: ids.map((id) => ({ id, label: id })),
            selected,
            enabled: true,
            onSelect: select,
            children: { calendar: null, clients: null, shop: null, more: null },
          }),
        ),
      );
      drag.onLayout({ nativeEvent: { layout: { width: 320 } } } as LayoutChangeEvent);
    };
    const tabs: MainTab[] = ['calendar', 'clients', 'more'];
    render('clients', tabs);
    swipe(-100);
    swipe(-110);
    swipe(120);
    expect(select.mock.calls).toEqual([['more'], ['calendar']]);
    render('calendar', tabs);
    expect(surface.index).toBe(0);
    swipe(-90);
    expect(select.mock.calls).toEqual([['more'], ['calendar'], ['clients']]);
  },
);
