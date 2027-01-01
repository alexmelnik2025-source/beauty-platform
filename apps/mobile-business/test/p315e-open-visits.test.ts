import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type MyWaitlist, type OpenVisits } from '../src/api';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { useOpenVisits } from '../src/screens/useOpenVisits';
import { readMyWaitlist, useWaitingCount } from '../src/waitingCount';

vi.mock('react-native', () => vi.importActual('react-native-web'));

// Keep hook slots between renders in Node. Commit effects after capturing the visible state.
let index = 0;
const slots: unknown[] = [];
let commit: (() => void) | undefined;
let cleanup: (() => void) | void;
vi.mock('react', async (original) => {
  function state<T>(initial: T | (() => T)) {
    const i = index++;
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? (initial as () => T)() : initial;
    return [
      slots[i],
      (value: T | ((old: T) => T)) => {
        slots[i] = typeof value === 'function' ? (value as (old: T) => T)(slots[i] as T) : value;
      },
    ] as const;
  }
  function changed(deps: unknown[]) {
    const i = index++;
    const old = slots[i] as unknown[] | undefined;
    slots[i] = deps;
    return !old || deps.some((v, j) => v !== old[j]);
  }
  return {
    ...(await original<typeof import('react')>()),
    useState: state,
    useRef: (current: unknown) => state({ current })[0],
    useCallback: (fn: unknown, deps: unknown[]) => {
      const i = index++;
      if (changed(deps)) slots[i] = fn;
      return slots[i];
    },
    useEffect: (effect: () => typeof cleanup, deps: unknown[]) => {
      if (changed(deps))
        commit = () => {
          cleanup?.();
          cleanup = effect();
        };
    },
  };
});

function render<T>(hook: () => T) {
  index = 0;
  const result = hook();
  commit?.();
  commit = undefined;
  return result;
}

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  slots.length = 0;
});

function setup() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const salon: SalonChoice = {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'a',
    locationName: 'A',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'owner',
  };
  return {
    salon,
    api,
    visits: vi.spyOn(api, 'openVisits'),
    waiting: vi.spyOn(api, 'myWaitlist'),
    open: (choice = salon) => render(() => useOpenVisits(api, choice)),
    count: (choice = salon, enabled = true) => render(() => useWaitingCount(api, choice, enabled)),
  };
}

const date = '2026-12-28';
const empty: OpenVisits = { total: 0, days: [], visits: [] };
const page: OpenVisits = {
  total: 101,
  days: [{ date, count: 101 }],
  visits: Array.from({ length: 100 }, (_, i) => ({
    appointmentId: String(i),
    date,
    time: '00:00',
    staffName: 'A',
    customerName: null,
    serviceName: 'Cut',
  })),
};
function clients(n: number): MyWaitlist {
  return {
    items: Array.from({ length: n }, (_, i) => ({
      id: String(i),
      date,
      serviceId: 'cut',
      serviceName: 'Cut',
      anyStaff: true,
      firstName: 'A',
      phone: null,
      email: null,
      status: 'waiting',
      createdAt: '2026-12-27T23:00:00Z',
      windowFrom: null,
      windowTo: null,
      needsPhone: true,
    })),
  };
}
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

it('ignores a late page after a second refresh closes the remaining visits', async () => {
  const { visits, open } = setup();
  const late = Promise.withResolvers<OpenVisits>();
  visits.mockReturnValueOnce(late.promise).mockResolvedValueOnce(empty);
  await open().load();
  expect(visits.mock.calls[0]![2]?.aborted).toBe(true);
  late.resolve(page);
  await settle();
  expect(open()).toMatchObject({ list: empty, loading: false, failure: null, more: undefined });
});

it('switches salons without showing the previous page or carrying its limit over', async () => {
  const { visits, open, salon } = setup();
  const other = { ...salon, locationId: 'b' };
  const pending = Promise.withResolvers<OpenVisits>();
  visits
    .mockResolvedValueOnce(page)
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new Error('offline'));
  open();
  await settle();
  const loadingMore = open().more!();
  expect(visits.mock.calls[1]?.[1]).toBe(1000);
  expect(open(other).list).toBeNull();
  expect(visits.mock.calls[2]?.slice(0, 2)).toEqual(['b', 100]);
  pending.resolve(page);
  await loadingMore;
  await settle();
  expect(open(other)).toMatchObject({ list: null, loading: false, failure: expect.any(Error) });
  visits.mockResolvedValueOnce(empty);
  await open(other).load();
  expect(open(other)).toMatchObject({ list: empty, failure: null });
});

it.each([
  { total: 1, days: [] },
  { total: 0, visits: [] },
  { ...empty, total: -1 },
])('rejects incomplete open visits and retries %#', async (bad) => {
  const { visits, open } = setup();
  visits.mockResolvedValueOnce(bad as OpenVisits).mockResolvedValueOnce(empty);
  open();
  await settle();
  expect(open()).toMatchObject({ list: null, failure: expect.any(Error), loading: false });
  await open().load();
  expect(open()).toMatchObject({ list: empty, failure: null });
});

it.each([0, 1, 2, 5, 11, 22])(
  'uses the screen cache for %i waiting clients only while enabled',
  async (n) => {
    const { api, salon, waiting, count } = setup();
    waiting.mockResolvedValueOnce(clients(n));
    await readMyWaitlist(api, salon, new AbortController().signal);
    count();
    expect(count()).toBe(n);
    expect(count(salon, false)).toBe(0);
    expect(waiting).toHaveBeenCalledTimes(1);
  },
);

it('never renders the previous count while switching salons', async () => {
  const { salon, waiting, count } = setup();
  const other = { ...salon, locationId: 'b' };
  waiting.mockResolvedValueOnce(clients(11)).mockResolvedValueOnce(clients(2));
  count();
  await settle();
  expect(count()).toBe(11);
  expect(count(other)).toBe(0);
  await settle();
  expect(count(other)).toBe(2);
});

it('does not let a cancelled response overwrite a newer screen read on return', async () => {
  const { api, salon, waiting, count } = setup();
  const late = Promise.withResolvers<MyWaitlist>();
  waiting.mockReturnValueOnce(late.promise).mockResolvedValueOnce(clients(2));
  count();
  count(salon, false);
  expect(waiting.mock.calls[0]![2]?.aborted).toBe(true);
  await readMyWaitlist(api, salon, new AbortController().signal);
  late.resolve(clients(22));
  await settle();
  count();
  expect(count()).toBe(2);
});

it('keeps an incomplete waitlist out of the cache', async () => {
  const { api, salon, waiting, count } = setup();
  waiting.mockResolvedValueOnce({} as MyWaitlist).mockResolvedValueOnce(clients(5));
  await expect(readMyWaitlist(api, salon, new AbortController().signal)).rejects.toBeInstanceOf(
    ApiError,
  );
  expect(count()).toBe(0);
  await settle();
  expect(count()).toBe(5);
});
