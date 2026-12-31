import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import { BusinessApi } from '../src/api';
import { calendarFilters } from '../src/calendarColumns';
import { restoreSalonDrafts } from '../src/formDrafts';
import { BusinessNetwork, OfflineError } from '../src/network';
import { SalonReadCache } from '../src/screens/HistoryScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { readOwnCalendar, saveOwnCalendar, tokenStore } from '../src/storage';

type Salon = SalonChoice & { drafts: Awaited<ReturnType<typeof restoreSalonDrafts>> };
type Day = { salon: Salon; api: BusinessApi; onSignOut: () => Promise<void> };
type Login = { api: BusinessApi; onSignedIn: () => Promise<void> };
type Stage = { kind: string };

const device = vi.hoisted(() => ({
  stage: undefined as Stage | undefined,
  drafts: new Map<string, Salon['drafts']>(),
  day: undefined as Day | undefined,
  login: undefined as Login | undefined,
  api: undefined as BusinessApi | undefined,
  network: undefined as BusinessNetwork | undefined,
}));

// Keep App's session and salon stores across static renders, including the sign-in screen.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useEffect(effect: () => void) {
      if (!device.stage) effect();
    },
    useMemo(factory: () => unknown, deps: unknown[]) {
      const value = react.useMemo(factory, deps);
      if (value instanceof BusinessNetwork) return (device.network ??= value);
      if (value instanceof BusinessApi) return (device.api ??= value);
      return value;
    },
    useRef(initial: unknown) {
      return react.useRef(initial instanceof Map ? device.drafts : initial);
    },
    useState(initial: Stage | null) {
      if (initial?.kind !== 'loading') return react.useState(initial);
      return [
        device.stage ?? initial,
        (next: Stage | ((stage: Stage) => Stage)) => {
          device.stage = typeof next === 'function' ? next(device.stage ?? initial) : next;
        },
      ];
    },
  };
});
vi.mock('react-native', async () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', SafeAreaProvider: 'div' }));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('../src/screens/NewSalonScreen', () => ({ clearCompletedSalons: vi.fn() }));
vi.mock('../src/screens/SettleGate', () => ({
  SettleGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/screens/SignInScreen', () => ({
  SignInScreen(props: Login) {
    device.login = props;
    return 'sign-in';
  },
}));
vi.mock('../src/screens/DayScreen', () => ({
  DayScreen(props: Day) {
    device.day = props;
    return props.salon.locationName;
  },
}));
vi.mock('../src/OfflineBanner', () => ({ OfflineBanner: () => null }));
vi.mock('../src/ui', async () => ({
  BusinessNetworkContext: (await import('react')).createContext(null),
  colors: {},
  ErrorText: () => 'failed',
  Button: () => null,
}));

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const render = () => renderToStaticMarkup(createElement(App));
const date = '2026-12-31';
const first = { user: 'one', org: 'org', location: 'north' };

afterEach(() => {
  vi.unstubAllGlobals();
  device.stage = device.day = device.login = device.api = device.network = undefined;
  device.drafts.clear();
});

function readDay({ api, salon: { orgId, locationId } }: Day) {
  return [
    api.calendar(orgId, locationId, date),
    api.customers(orgId, ''),
    api.tillCheck(orgId, locationId, date),
  ];
}

it.each([
  { name: 'another salon', user: 'one', org: 'other', location: 'south' },
  { name: 'another location in the same organization', user: 'one', org: 'org', location: 'south' },
  { name: 'another employee', user: 'two', org: 'org', location: 'north' },
])('isolates $name after signing out offline on the same device', async (next) => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    get length() {
      return storage.size;
    },
    key: (i: number) => [...storage.keys()][i],
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  vi.stubGlobal('fetch', fetcher);
  function respond(data: unknown) {
    fetcher.mockResolvedValueOnce(Response.json(data));
  }
  function account({ user, org, location }: typeof first, label: string) {
    respond({ accessToken: label, refreshToken: label + '-refresh' });
    respond({ user: { id: user }, organizations: [{ id: org, role: 'staff' }] });
    respond([{ id: location, name: label, currency: 'PLN' }]);
  }

  await tokenStore.set('saved');
  account(first, 'previous');
  render();
  await vi.waitFor(() => expect(device.stage?.kind).toBe('day'));
  expect(render()).toContain('previous');
  const old = device.day!;
  function dayData(label: string, countedGrosze: number) {
    const data = [
      { appointments: [{ id: label + '-visit' }] },
      [{ id: label + '-client' }],
      { date, cash: { countedGrosze } },
    ];
    data.forEach(respond);
    return data;
  }
  const previous = dayData('previous', 1700);
  const loadDay = (day: Day) => Promise.all(readDay(day));
  const cache = new SalonReadCache<Awaited<ReturnType<typeof loadDay>>>();
  expect(await cache.read(old.salon, () => loadDay(old))).toEqual(previous);
  calendarFilters.set(old.salon, 'previous staff');
  await saveOwnCalendar(first.user, first.location, true);
  expect(await readOwnCalendar(first.user, first.location)).toBe(true);

  fetcher.mockRejectedValue(new TypeError('offline'));
  const reads = readDay(old);
  const pending = Promise.allSettled(reads);
  await vi.waitFor(() => expect(device.network?.snapshot()?.retry).toBeTypeOf('function'));
  const retry = device.network!.snapshot()!.retry!;
  const fields = ['newVisit.manual.staffId', 'client.42.note', 'tillClose.' + date + '.amount'];
  for (const field of fields) old.salon.drafts.set(field, '', 'private');
  const saved = await restoreSalonDrafts(first.user, first.org, first.location);
  expect(fields.map((field) => saved.get(field)?.value)).toEqual(['private', 'private', 'private']);

  await old.onSignOut();
  expect(render()).toContain('sign-in');
  expect(await tokenStore.get()).toBeNull();
  expect(device.network!.snapshot()).toBeNull();
  expect(await pending).toEqual(
    reads.map(() => ({ status: 'rejected', reason: expect.any(OfflineError) })),
  );
  const cleared = await restoreSalonDrafts(first.user, first.org, first.location);
  expect(cleared.snapshot().size).toBe(0);

  account(next, 'current');
  const login = device.login!;
  await login.api.verifyCode({ email: 'staff@example.test' }, '123456', 'pl');
  await login.onSignedIn();
  expect(render()).toContain('current');
  const current = device.day!;
  expect(current.api).toBe(old.api);
  expect(current.salon).toMatchObject({ orgId: next.org, locationId: next.location });
  expect(cache.peek(old.salon)).toEqual(previous);
  expect(cache.peek(current.salon)).toBeUndefined();
  expect(calendarFilters.get(current.salon)).toBeUndefined();
  expect(await readOwnCalendar(next.user, next.location)).toBe(false);
  expect(current.salon.drafts.snapshot().size).toBe(0);

  fetcher.mockClear();
  retry();
  device.network!.reconnect();
  await Promise.resolve();
  expect(fetcher).not.toHaveBeenCalled();
  const fresh = dayData('current', 4200);
  expect(await cache.read(current.salon, () => loadDay(current))).toEqual(fresh);
  const orgPath = '/v1/organizations/' + next.org;
  const locationPath = orgPath + '/locations/' + next.location;
  expect(fetcher.mock.calls.map(([url]) => new URL(url, 'https://example.test').pathname)).toEqual([
    locationPath + '/calendar',
    orgPath + '/customers',
    locationPath + '/till-check',
  ]);
  for (const [, init] of fetcher.mock.calls) {
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer current');
  }
});
