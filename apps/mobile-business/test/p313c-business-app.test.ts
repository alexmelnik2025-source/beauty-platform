import { createElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import { todayIn } from '../src/day';
import { salonChoiceDetails } from '../src/screens/salonChoiceDetails';
import type { SalonChoice } from '../src/screens/SalonsScreen';

const app = vi.hoisted(() => ({
  stage: undefined as
    { kind: string; choices?: SalonChoice[]; salon?: { timeZone: string } } | undefined,
  locations: vi.fn(),
  retry: undefined as (() => Promise<void>) | undefined,
  signOut: vi.fn(),
  discard: vi.fn(),
  drafts: new Map(),
  logout: undefined as (() => Promise<void>) | undefined,
}));

// Run startup on the server and retain its stage for the next render.
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useRef(initial: unknown) {
      return react.useRef(initial instanceof Map ? app.drafts : initial);
    },
    useEffect(effect: () => void) {
      if (!app.stage) effect();
    },
    useState(initial: { kind?: string } | null) {
      if (initial?.kind !== 'loading') return react.useState(initial);
      return [
        app.stage ?? initial,
        (next: typeof app.stage) => {
          if (typeof next !== 'function') app.stage = next;
        },
      ];
    },
  };
});
vi.mock('react-native', async () => vi.importActual('react-native-web'));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', SafeAreaProvider: 'div' }));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('../src/storage', () => ({
  readLocale: async () => 'pl',
  tokenStore: {},
  readOpenTheme: () => 'Classic',
  readTheme: async () => 'Classic',
  saveOpenTheme: async () => true,
}));
vi.mock('../src/api', () => ({
  ApiError: class extends Error {},
  BusinessApi: class {
    signedIn = true;
    setRequestLocale() {}
    async me() {
      return { user: { id: 'user' }, organizations: [{ id: 'org', name: 'Salon', role: 'owner' }] };
    }
    locations = app.locations;
    signOut = app.signOut;
  },
}));
vi.mock('../src/formDrafts', () => ({
  restoreSalonDrafts: async () => ({ discard: app.discard }),
  FormDrafts: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/screens/NewSalonScreen', () => ({ clearCompletedSalons: vi.fn() }));
vi.mock('../src/screens/SignInScreen', () => ({}));
vi.mock('../src/screens/SettleGate', () => ({
  SettleGate: ({ onSignOut }: { onSignOut: () => Promise<void> }) => {
    app.logout = onSignOut;
    return null;
  },
}));
vi.mock('../src/screens/DayScreen', () => ({ DayScreen: () => null }));
vi.mock('../src/OfflineBanner', () => ({ OfflineBanner: () => null }));
vi.mock('../src/ui', async () => ({
  BusinessNetworkContext: (await import('react')).createContext(null),
  colors: {},
  ErrorText: () => null,
  Button: ({ onPress }: { onPress: () => Promise<void> }) => {
    app.retry = onPress;
    return null;
  },
}));

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

beforeEach(() => {
  vi.clearAllMocks();
  app.drafts.clear();
  app.stage = undefined;
  app.logout = undefined;
  app.retry = undefined;
});

const salon = { id: 'one', name: 'One', city: 'Paris', currency: 'EUR' };
async function start(locations: unknown[]) {
  app.locations.mockResolvedValue(locations);
  renderToStaticMarkup(createElement(App));
  await vi.waitFor(() => expect(app.stage).toBeDefined());
  return app.stage!;
}

it('can display a second salon without a city or name', async () => {
  const stage = await start([salon, { id: 'two', currency: 'EUR' }]);
  expect(stage.kind).toBe('salons');
  expect(salonChoiceDetails(stage.choices![1]!, 'Owner')).toBe('Owner');
});

it('opens the local calendar day even when the time zone has surrounding spaces', async () => {
  const stage = await start([{ ...salon, timezone: ' America/New_York ' }]);
  expect(stage.kind).toBe('day');
  expect(todayIn(stage.salon!.timeZone, new Date('2026-12-28T00:30:00Z'))).toBe('2026-12-27');
});

it('keeps the empty picker available for an account with no salons', async () => {
  expect(await start([])).toEqual({ kind: 'salons', choices: [] });
});

it('offers retry instead of opening the calendar without a location id', async () => {
  expect((await start([{ ...salon, id: '' }])).kind).toBe('failed');
  renderToStaticMarkup(createElement(App));
  app.locations.mockResolvedValue([salon]);
  await Promise.all([app.retry!(), app.retry!()]);
  expect(app.locations).toHaveBeenCalledTimes(2);
  expect(app.stage?.kind).toBe('day');
});

it('does not finish a second logout while the first one is still clearing the device', async () => {
  await start([salon]);
  renderToStaticMarkup(createElement(App));
  let finish!: () => void;
  app.signOut.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const first = app.logout!();
  const second = app.logout!();
  expect(second).toBe(first);
  finish();
  await Promise.all([first, second]);
  expect(app.signOut).toHaveBeenCalledTimes(1);
  expect(app.discard).toHaveBeenCalledTimes(1);
  expect(app.stage?.kind).toBe('signIn');
});
