import { act, createElement, useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import type { BusinessApi } from '../src/api';
import { restoreSalonDrafts } from '../src/formDrafts';
import { SalonReadCache } from '../src/salonReadCache';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Salon = SalonChoice & { drafts: Awaited<ReturnType<typeof restoreSalonDrafts>> };
type Day = { api: BusinessApi; salon: Salon; onChangeSalon(): void };
type Picker = { choices: Salon[]; onChoose(salon: Salon): void };
let day: Day | undefined;
let picker: Picker;
let retry: () => Promise<void>;
let resume: (state: string) => void;

function container({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  AppState: {
    addEventListener: (_: string, listener: typeof resume) => {
      resume = listener;
      return { remove() {} };
    },
  },
  StyleSheet: { create: (styles: object) => styles },
  ActivityIndicator: () => null,
  View: container,
  KeyboardAvoidingView: container,
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: container,
  SafeAreaProvider: container,
}));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('../src/storage', () => ({
  readLocale: async () => 'pl',
  readOpenTheme: () => 'Classic',
  readTheme: async () => 'Classic',
  saveOpenTheme: async () => {},
  tokenStore: { get: async () => 'saved', set: async () => {} },
}));
vi.mock('../src/ui', async () => ({
  BusinessNetworkContext: (await import('react')).createContext(null),
  colors: {},
  ErrorText: () => null,
  Button: ({ onPress }: { onPress: typeof retry }) => {
    retry = onPress;
    return null;
  },
}));
vi.mock('../src/OfflineBanner', () => ({ OfflineBanner: () => null }));
vi.mock('../src/calendarNavigation', () => ({ CalendarNavigation: container }));
vi.mock('../src/screens/SettleGate', () => ({ SettleGate: container }));
vi.mock('../src/screens/NewSalonScreen', () => ({ clearCompletedSalons: vi.fn() }));
vi.mock('../src/screens/SignInScreen', () => ({ SignInScreen: () => null }));
vi.mock('../src/screens/SalonsScreen', () => ({
  SalonsScreen: (props: Picker) => {
    picker = props;
    return null;
  },
}));
vi.mock('../src/screens/DayScreen', () => ({
  DayScreen: (props: Day) => {
    useEffect(() => {
      day = props;
      return () => {
        day = undefined;
      };
    }, [props]);
    return null;
  },
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
let locations: string[];
let membership: number;
let listStatus: number;
let denied: number;
let role: string;
let grants: Record<string, boolean>;
const catalog = vi.fn(async () => Response.json({ me: { role, permissions: grants } }));
const drafts = (location = 'one', org = 'org', user = 'user') =>
  restoreSalonDrafts(user, org, location);
const note = 'newVisit.note';
/** The server always says why with its code. */
const refusal = (status: number) =>
  Response.json({ error: { code: status === 404 ? 'NOT_FOUND' : 'FORBIDDEN' } }, { status });

beforeEach(() => {
  role = 'staff';
  grants = {};
  locations = ['one', 'two'];
  membership = 200;
  listStatus = 200;
  denied = 404;
  catalog.mockClear();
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
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url, 'https://example.test').pathname;
    if (path.endsWith('/auth/refresh')) return Response.json({ accessToken: 'active' });
    if (path === '/v1/me')
      return Response.json({
        user: { id: 'user' },
        organizations: [
          { id: 'org', role },
          { id: 'other', role: 'owner' },
        ],
      });
    if (path.endsWith('/other/locations')) return Response.json([{ id: 'one' }]);
    if (path.endsWith('/org/locations'))
      return listStatus === 200
        ? Response.json(locations.map((id) => ({ id })))
        : refusal(listStatus);
    if (path.endsWith('/org/permissions') && init.method === 'GET') {
      if (membership === 200) return catalog();
      return refusal(membership);
    }
    return refusal(denied);
  });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }));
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
});

async function launch() {
  await act(async () => root.render(createElement(App)));
  for (const salon of picker.choices) salon.drafts.set(note, '', salon.orgId + salon.locationId);
  act(() => picker.onChoose(picker.choices[0]!));
  return day!;
}

it.each([403, 404])(
  'closes on a direct permissions %i and forgets the removed membership even after restart',
  async (status) => {
    const { api, salon } = await launch();
    const cache = new SalonReadCache<string>();
    cache.set(salon, 'private');
    (await drafts('one', 'org', 'another')).set(note, '', 'untouched');
    membership = status;
    await act(async () => {
      await expect(api.permissions('org')).rejects.toMatchObject({ status });
    });
    expect(day).toBeUndefined();
    expect(cache.peek(salon)).toBeUndefined();
    cache.set(salon, 'late');
    expect(cache.peek(salon)).toBeUndefined();
    const read = vi.fn();
    await expect(cache.read(salon, read)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
    salon.drafts.set(note, '', 'late');
    expect(salon.drafts.snapshot().size).toBe(0);
    expect((await drafts()).snapshot().size).toBe(0);
    expect((await drafts('two')).snapshot().size).toBe(0);
    expect((await drafts('one', 'other')).get(note)?.value).toBe('otherone');
    expect((await drafts('one', 'org', 'another')).get(note)?.value).toBe('untouched');
    membership = 200;
    await act(retry);
    act(() => picker.onChoose(picker.choices[0]!));
    expect(day!.salon.drafts.snapshot().size).toBe(0);
    expect(day!.salon).not.toBe(salon);
  },
);

it.each([403, 404])('checks membership after a %i from a salon request', async (status) => {
  const { api } = await launch();
  membership = status;
  denied = status;
  await act(async () => {
    const request =
      status === 403
        ? api.updateOrganization('org', { name: 'Test' })
        : api.appointment('org', 'one', 'gone');
    await expect(request).rejects.toMatchObject({ status });
  });
  expect(day).toBeUndefined();
  expect((await drafts()).snapshot().size).toBe(0);
});

it('forgets only a removed location on resume even if organization permissions are unchanged', async () => {
  const { api } = await launch();
  await api.permissions('org');
  locations = ['two'];
  await act(async () => resume('active'));
  expect(day).toBeUndefined();
  expect((await drafts()).snapshot().size).toBe(0);
  expect((await drafts('two')).get(note)?.value).toBe('orgtwo');
});

it.each([
  ['owner', {}],
  ['manager', {}],
  ['staff', { frontDesk: true }],
  ['staff', { viewClientContacts: true }],
  ['staff', { viewClientContacts: false }],
] as const)('keeps %s %j on a missing visit and a denied action', async (member, rights) => {
  role = member;
  grants = rights;
  const { api, salon } = await launch();
  await act(async () => {
    await expect(api.appointment('org', 'one', 'gone')).rejects.toMatchObject({ status: 404 });
  });
  expect(day?.salon).toBe(salon);
  denied = 403;
  await act(async () => {
    await expect(api.updateOrganization('org', { name: 'Test' })).rejects.toMatchObject({
      status: 403,
    });
  });
  expect(day?.salon).toBe(salon);
  expect((await drafts()).get(note)?.value).toBe('orgone');
});

it('ignores a foreign organization and a late denial after switching salons', async () => {
  const { api, salon, onChangeSalon } = await launch();
  await act(async () => {
    await expect(api.permissions('foreign')).rejects.toMatchObject({ status: 404 });
  });
  expect(catalog).not.toHaveBeenCalled();
  const late = Promise.withResolvers<Response>();
  catalog.mockReturnValueOnce(late.promise);
  const pending = api.permissions('org');
  act(onChangeSalon);
  const other = picker.choices[2]!;
  act(() => picker.onChoose(other));
  await act(async () => {
    late.resolve(Response.json({}, { status: 403 }));
    await expect(pending).rejects.toMatchObject({ status: 403 });
  });
  expect(day?.salon).toBe(other);
  expect(salon.drafts.get(note)?.value).toBe('orgone');
  expect(other.drafts.get(note)?.value).toBe('otherone');
});

it('does not erase drafts if the access check fails temporarily', async () => {
  const { api, salon } = await launch();
  membership = 503;
  await act(async () => {
    await expect(api.appointment('org', 'one', 'gone')).rejects.toMatchObject({ status: 404 });
  });
  expect(day?.salon).toBe(salon);
  expect((await drafts()).get(note)?.value).toBe('orgone');
});

it('does not take a 404 of a proxy, without the code of our server, for lost access', async () => {
  const { api, salon } = await launch();
  catalog.mockResolvedValue(new Response('', { status: 404 }));
  await act(async () => {
    await expect(api.permissions('org')).rejects.toMatchObject({ status: 404 });
    resume('active');
  });
  expect(day?.salon).toBe(salon);
  expect((await drafts()).get(note)?.value).toBe('orgone');
  catalog.mockImplementation(async () => Response.json({ me: { role, permissions: grants } }));
});

it('reconciles drafts when a location disappeared while the app was closed', async () => {
  await launch();
  locations = ['two'];
  await act(async () => root.render(createElement(App, { key: 'restart' })));
  expect((await drafts()).snapshot().size).toBe(0);
  expect((await drafts('two')).get(note)?.value).toBe('orgtwo');
  expect((await drafts('one', 'other')).get(note)?.value).toBe('otherone');
});

it('honours a denied membership even if loading locations fails first', async () => {
  await launch();
  const response = Promise.withResolvers<Response>();
  listStatus = 503;
  catalog.mockReturnValueOnce(response.promise);
  await act(async () => resume('active'));
  expect(day).toBeDefined();
  await act(async () => response.resolve(refusal(404)));
  expect(day).toBeUndefined();
  expect((await drafts()).snapshot().size).toBe(0);
});

it.each([403, 404])(
  'skips an organization denied with %i during restart and opens the remaining salon',
  async (status) => {
    await launch();
    listStatus = status;
    await act(async () => root.render(createElement(App, { key: 'restart' })));
    expect(day?.salon.orgId).toBe('other');
    expect(day?.salon.drafts.get(note)?.value).toBe('otherone');
    expect((await drafts()).snapshot().size).toBe(0);
    expect((await drafts('two')).snapshot().size).toBe(0);
  },
);
