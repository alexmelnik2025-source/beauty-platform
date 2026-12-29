import { expect, it, vi } from 'vitest';
import type { BusinessApi, MyWaitlist } from '../src/api';
import { historyLine, type HistoryEntry } from '../src/history';
import { DICTIONARIES } from '../src/i18n';
import { canTake, timesForClient } from '../src/myWaitlist';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import type { SalonReadCache } from '../src/screens/HistoryScreen';
import { readMyWaitlist } from '../src/waitingCount';

vi.mock('react-native', () => ({ StyleSheet: { create: (styles: unknown) => styles } }));
vi.mock('../src/ui', () => ({ colors: {} }));
const caches = vi.hoisted(() => [] as SalonReadCache<MyWaitlist>[]);
vi.mock('../src/screens/HistoryScreen', async (original) => {
  const { SalonReadCache } = await original<typeof import('../src/screens/HistoryScreen')>();
  return {
    SalonReadCache: class extends SalonReadCache<MyWaitlist> {
      constructor() {
        super();
        caches.push(this);
      }
    },
  };
});

const en = DICTIONARIES.en;
const entry = { actor: null, at: '2026-12-31T23:10:00Z', date: null } as HistoryEntry;
it('keeps the actor without inventing a time for incomplete history', () => {
  for (const at of ['', null, 'broken']) {
    expect(historyLine({ ...entry, at } as HistoryEntry, en, 'en', 'Europe/Warsaw')).toBe(
      en.history.system,
    );
  }
});
it('does not roll an impossible schedule day into March', () => {
  expect(historyLine({ ...entry, date: '2026-02-29' }, en, 'en', 'UTC')).toBe(
    historyLine(entry, en, 'en', 'UTC'),
  );
});
it('uses the calendar fallback at midnight for an unsupported salon zone', () => {
  expect(historyLine(entry, en, 'en', 'Unknown/Zone')).toMatch(/1 Jan 2027.*00:10/);
});

const times = [{ time: '23:30' }, { time: '23:45' }];
it.each([
  [null, '24:00'],
  ['23:00', null],
  ['23:00', '24:15'],
  ['23:00', '23:75'],
])('rejects a damaged window %s to %s', (windowFrom, windowTo) => {
  expect(timesForClient(times, { windowFrom, windowTo }, 30)).toEqual([]);
});
it('requires a valid duration even at the last start of the day', () => {
  const window = { windowFrom: '23:00', windowTo: '24:00' };
  expect(timesForClient(times, window, 30)).toEqual([times[0]]);
  expect(timesForClient(times, window, 0)).toEqual([]);
});
it('does not assume a phone is available when the flag is missing', () => {
  expect(canTake({ status: 'waiting' } as Parameters<typeof canTake>[0])).toBe(false);
});

const salon = { orgId: 'org', locationId: 'location' } as SalonChoice;
const oldList = { items: [{ id: 'one' }] } as MyWaitlist;
it('keeps the newer badge when a slow request finishes last', async () => {
  let finish!: (value: MyWaitlist) => void;
  const slow = new Promise<MyWaitlist>((resolve) => {
    finish = resolve;
  });
  const api = {
    myWaitlist: vi.fn().mockReturnValueOnce(slow).mockResolvedValue({ items: [] }),
  } as unknown as BusinessApi;
  const first = readMyWaitlist(api, salon, new AbortController().signal);
  await readMyWaitlist(api, salon, new AbortController().signal);
  finish(oldList);
  await first;
  expect(caches[0]?.peek(salon)?.items).toEqual([]);
});
it('drops the previous badge after access is lost', async () => {
  const api = {
    myWaitlist: vi.fn().mockResolvedValueOnce(oldList).mockRejectedValue(new Error('Forbidden')),
  } as unknown as BusinessApi;
  await readMyWaitlist(api, salon, new AbortController().signal);
  await expect(readMyWaitlist(api, salon, new AbortController().signal)).rejects.toThrow(
    'Forbidden',
  );
  expect(caches[0]?.peek(salon)).toBeUndefined();
});
it('does not count missing rows or pass them to the screen', async () => {
  const api = { myWaitlist: async () => ({ items: [null] }) } as unknown as BusinessApi;
  await expect(readMyWaitlist(api, salon, new AbortController().signal)).rejects.toThrow();
});
it('does not cache a response after the screen closes', async () => {
  const controller = new AbortController();
  const api = { myWaitlist: async () => oldList } as unknown as BusinessApi;
  const request = readMyWaitlist(api, salon, controller.signal);
  controller.abort();
  await request.catch(() => undefined);
  expect(caches[0]?.peek(salon)).toBeUndefined();
});
