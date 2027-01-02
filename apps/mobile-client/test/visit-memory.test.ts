import { LOCALES } from '../src/i18n';
import { offlineWords } from '../src/screens/offlineWords';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type ClientAppointment } from '../src/api';
import {
  createVisitMemory,
  KEPT_VISITS,
  nearestVisit,
  noConnection,
  parseCopy,
  type CopyStore,
} from '../src/visitMemory';

const NOW = Date.parse('2027-01-02T07:40:00Z');
const HOUR = 3_600_000;
const offline = new TypeError('Network request failed');
const first = { id: 'first', locale: 'pl' as const };

function visit(id: string, inHours: number, more: object = {}) {
  const start = new Date(NOW + inHours * HOUR);
  return {
    id,
    status: 'confirmed',
    start: start.toISOString(),
    end: new Date(+start + HOUR).toISOString(),
    date: start.toISOString().slice(0, 10),
    time: '10:00',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    discountGrosze: 0,
    awaitingApproval: false,
    changeableUntil: start.toISOString(),
    canChange: true,
    service: { id: 's', name: 'Strzyżenie', durationMinutes: 60, priceGrosze: 14000 },
    staff: { id: 'm', displayName: 'Nazar' },
    salon: {
      name: 'GESTALT',
      slug: 'gestalt',
      addressLine: 'ul. Łopuszańska 57',
      city: 'Warszawa',
      postalCode: '02-232',
      state: null,
      phone: '+48453354786',
    },
    wishes: { mood: 'quiet', drink: 'coffee', note: 'secret note' },
    wishQuestions: { mood: true, drinks: [], note: true },
    coupons: [{ id: 'c', code: 'SECRET-CODE', name: '10%', discountGrosze: 0 }],
    promoCode: { code: 'PROMO', currency: 'PLN', discountGrosze: 0, percent: null },
    canChangeWishes: true,
    bookAgain: null,
    canRate: false,
    ...more,
  } as unknown as ClientAppointment;
}

function phone(saved: string | null = null) {
  const disk = { text: saved };
  const store: CopyStore = {
    get: async () => disk.text,
    set: async (text) => {
      disk.text = text;
    },
    clear: async () => {
      disk.text = null;
    },
  };
  const api = new ClientApi('', { get: async () => 'token', set: async () => undefined });
  const appointments = vi.spyOn(api, 'appointments');
  return { disk, api, appointments, memory: createVisitMemory(api, store) };
}

async function savedCopy(...visits: ClientAppointment[]) {
  const { memory, appointments, disk } = phone();
  await memory.own(first);
  appointments.mockResolvedValue({ items: visits });
  await memory.read();
  return disk.text!;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

it('keeps the time of reading and only what the list and the visit show', async () => {
  const text = await savedCopy(visit('a', 72));
  const copy = parseCopy(text)!;
  expect(copy.readAt).toBe(NOW);
  expect(copy.visits[0]).toMatchObject({
    id: 'a',
    time: '10:00',
    salon: { addressLine: 'ul. Łopuszańska 57', phone: '+48453354786' },
  });
  for (const secret of ['secret note', 'coffee', 'SECRET-CODE', 'PROMO', 'token', 'wish'])
    expect(text).not.toContain(secret);
});

it('opens without internet with the copy of the nearest visits, finished ones dropped', async () => {
  const text = await savedCopy(visit('soon', 2), visit('later', 72));
  vi.setSystemTime(NOW + 4 * HOUR);
  const { memory } = phone(text);
  expect(await memory.openOffline()).toEqual(first);
  const state = memory.snapshot();
  expect(state).toMatchObject({ offline: true, readAt: NOW });
  expect(state.visits!.map((v) => v.id)).toEqual(['later']);
  expect(nearestVisit(state.visits, NOW + 74 * HOUR)).toBeNull();
});

it.each([
  ['damaged', '{"v":1,"person"'],
  ['empty', ''],
  ['of an older format', JSON.stringify({ v: 0, person: first, readAt: NOW, visits: [] })],
  ['without a person', JSON.stringify({ v: 1, readAt: NOW, visits: [] })],
  ['with a broken visit', JSON.stringify({ v: 1, person: first, readAt: NOW, visits: [{}] })],
])('ignores a copy that is %s', async (_, text) => {
  const { memory } = phone(text);
  expect(await memory.openOffline()).toBeNull();
  expect(memory.snapshot().visits).toBeNull();
});

it.each([401, 403, 404, 500])('never shows the copy for an answer %s', async (status) => {
  const { memory, appointments } = phone(await savedCopy(visit('a', 72)));
  await memory.own(first);
  expect(memory.snapshot().visits).toHaveLength(1);
  appointments.mockRejectedValue(new ApiError(status, 'no'));
  await expect(memory.read()).rejects.toThrow();
  expect(memory.snapshot()).toMatchObject({ visits: null, offline: false });
});

it('tells a lost connection from an answer', () => {
  expect(noConnection(offline)).toBe(true);
  expect(noConnection(new Error('fetch failed: no route'))).toBe(true);
  for (const status of [401, 403, 404, 502, 503]) {
    expect(noConnection(new ApiError(status, 'x'))).toBe(false);
  }
});

it('goes back to the server’s visits once the connection returns', async () => {
  const { memory, appointments, disk } = phone(await savedCopy(visit('a', 72)));
  await memory.own(first);
  appointments.mockRejectedValueOnce(offline);
  await expect(memory.read()).rejects.toThrow();
  expect(memory.snapshot()).toMatchObject({ offline: true, readAt: NOW });
  vi.setSystemTime(NOW + HOUR);
  appointments.mockResolvedValueOnce({ items: [visit('b', 50)] });
  await memory.read();
  expect(memory.snapshot()).toMatchObject({ offline: false, readAt: NOW + HOUR });
  expect(parseCopy(disk.text)!.visits.map((v) => v.id)).toEqual(['b']);
});

it('erases the copy on leaving, and an answer that comes later does not bring it back', async () => {
  const { memory, appointments, disk } = phone(await savedCopy(visit('a', 72)));
  await memory.own(first);
  const late = Promise.withResolvers<{ items: ClientAppointment[] }>();
  appointments.mockReturnValueOnce(late.promise);
  const read = memory.read();
  await memory.forget();
  late.resolve({ items: [visit('a', 72)] });
  await read;
  expect(disk.text).toBeNull();
  expect(memory.snapshot().visits).toBeNull();
  expect(await memory.openOffline()).toBeNull();
});

it('erases the copy when another person signs in', async () => {
  const { memory, disk } = phone(await savedCopy(visit('a', 72)));
  await memory.own({ id: 'second', locale: 'pl' });
  expect(memory.snapshot().visits).toBeNull();
  expect(disk.text).toBeNull();
});

it('shows a move or a cancellation at once and reads the visits again', async () => {
  const { memory, appointments, disk } = phone();
  await memory.own(first);
  appointments.mockResolvedValue({ items: [visit('a', 48), visit('b', 72)] });
  await memory.read();
  memory.products('a', 3995);
  expect(memory.isStale()).toBe(false);
  memory.changed(visit('a', 96));
  expect(memory.snapshot().visits!.map((v) => v.id)).toEqual(['b', 'a']);
  expect(memory.snapshot().visits![1]!.productsGrosze).toBe(3995);
  memory.changed(visit('b', 72, { status: 'cancelled' }));
  expect(parseCopy(disk.text)!.visits.map((v) => v.id)).toEqual(['a']);
  expect(memory.isStale()).toBe(true);
  // Products changed elsewhere: the sum is unknown, not the old one.
  memory.productsChanged();
  expect(parseCopy(disk.text)!.visits[0]!.productsGrosze).toBeUndefined();
});

it('asks once for the start screen and "My visits" opened together, and keeps the nearest', async () => {
  const { memory, appointments } = phone();
  await memory.own(first);
  appointments.mockResolvedValue({
    items: Array.from({ length: 15 }, (_, i) => visit(`v${i}`, 20 + i)),
  });
  await Promise.all([memory.read(), memory.read()]);
  expect(appointments).toHaveBeenCalledTimes(1);
  expect(memory.snapshot().visits).toHaveLength(KEPT_VISITS);
  // "My visits" a moment later gets the same full answer; after a change the server is asked.
  expect((await memory.latest()).items).toHaveLength(15);
  expect(appointments).toHaveBeenCalledTimes(1);
  memory.changed();
  await memory.latest();
  expect(appointments).toHaveBeenCalledTimes(2);
});

it('has the words of the offline banner in every language', () => {
  for (const locale of LOCALES) expect(offlineWords[locale].from).toContain('{when}');
});
