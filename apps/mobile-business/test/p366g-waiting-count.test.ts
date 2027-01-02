import { act, createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type MyWaitlist } from '../src/api';
import { timesForClient } from '../src/myWaitlist';
import { freeTimes } from '../src/newVisit';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { readMyWaitlist, useWaitingCount } from '../src/waitingCount';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
afterEach(() => vi.unstubAllGlobals());

const salon: SalonChoice = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'a',
  locationName: 'A',
  city: 'Warsaw',
  currency: 'PLN',
  role: 'owner',
};

it('discards a large cached badge after a partial refresh and caches a confirmed zero', async () => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const items = Array.from({ length: 10_000 }, (_, i) => ({ id: String(i) }));
  const load = vi
    .spyOn(api, 'myWaitlist')
    .mockResolvedValueOnce({ items } as MyWaitlist)
    .mockResolvedValueOnce({ items: [...items, {}] } as MyWaitlist)
    .mockResolvedValueOnce({ items: [] });
  const refresh = () => readMyWaitlist(api, salon, new AbortController().signal);
  let count = -1;
  function Menu() {
    count = useWaitingCount(api, salon, true);
    return null;
  }
  const open = (key: string) => act(async () => root.render(createElement(Menu, { key })));
  try {
    await refresh();
    await open('large');
    expect(count).toBe(10_000);
    expect(load).toHaveBeenCalledTimes(1);

    await expect(refresh()).rejects.toBeInstanceOf(ApiError);
    await open('retry');
    expect(count).toBe(0);
    expect(load).toHaveBeenCalledTimes(3);

    await open('cached');
    expect(count).toBe(0);
    expect(load).toHaveBeenCalledTimes(3);
  } finally {
    act(() => root.unmount());
  }
});

it('offers no visit when only past dates have space for the full requested duration', () => {
  const date = '2027-01-01';
  const slot = (day: string, time: string) => ({
    date: day,
    time,
    start: day + 'T' + time + ':00+01:00',
    staffIds: ['staff'],
    discountPercent: null,
  });
  const availability = {
    timezone: 'Europe/Warsaw',
    serviceId: 'cut',
    durationMinutes: 30,
    slots: [slot('2026-12-30', '09:00'), slot('2026-12-31', '09:30'), slot(date, '09:35')],
  };
  const window = { windowFrom: '09:00', windowTo: '10:00' };
  const offers = () =>
    timesForClient(freeTimes(availability, 'staff', date), window, availability.durationMinutes);
  expect(offers()).toEqual([]);
  availability.slots.push(slot(date, '09:30'));
  expect(offers()).toEqual([{ time: '09:30', start: '2027-01-01T09:30:00+01:00' }]);
});
