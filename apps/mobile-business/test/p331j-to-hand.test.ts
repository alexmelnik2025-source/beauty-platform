import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type MyWaitlist, type VisitReservations } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { findPickup, matchPickup, scannedPickupCode } from '../src/pickupCode';
import { ToHandSection } from '../src/screens/ToHandSection';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { readMyWaitlist, useWaitingCount } from '../src/waitingCount';

type Control = {
  onHand?: () => void;
  a11yLabel?: string;
  children?: ReactNode;
  onPress?: () => void;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: ({ children }: Control) => children,
  Text: control,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Button: control,
}));
vi.mock('../src/screens/OrderSheet', () => ({ HandoverSheet: control, orderTime: () => '' }));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
let salon: SalonChoice;
let api: BusinessApi;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  salon = {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'a',
    locationName: 'A',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'owner',
  };
  api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.ru;
const button = (label: string) => [...controls].find((c) => c.a11yLabel === label);
const row: VisitReservations['reservations'][number] = {
  productId: 'gel',
  productActive: true,
  unitPriceGrosze: 500,
  photoId: null,
  createdAt: '2026-12-29T08:00:00Z',
  saleId: null,
  id: 'r',
  status: 'reserved',
  name: 'Gel',
  quantity: 1,
  totalGrosze: 500,
};
const available = { reservations: [row], toHandGrosze: 500 };
const give = fill(t.products.toHandGiveFor, { name: row.name });
async function renderVisit(show = true) {
  await act(async () =>
    root.render(
      show
        ? createElement(ToHandSection, {
            api,
            salon,
            t,
            locale: 'ru',
            appointmentId: 'visit',
            timeZone: 'Europe/Warsaw',
            visit: {
              date: '2026-12-29',
              time: '10:00',
              customer: null,
              staff: { id: 's', displayName: 'Sam' },
            },
            canChange: true,
            completed: true,
            onHanded: vi.fn(),
          })
        : null,
    ),
  );
}

it.each<VisitReservations>([
  { reservations: [], toHandGrosze: 0 },
  {
    reservations: [
      { ...row, status: 'expired' },
      { ...row, id: 'c', status: 'cancelled' },
    ],
    toHandGrosze: 0,
  },
])('hides an empty section and reads again on reopening %#', async (response) => {
  const read = vi
    .spyOn(api, 'visitReservations')
    .mockResolvedValueOnce(response)
    .mockResolvedValueOnce(available);
  await renderVisit();
  expect(controls.size).toBe(0);
  await renderVisit(false);
  await renderVisit();
  expect(read).toHaveBeenCalledTimes(2);
  expect(button(give)).toBeDefined();
});

it.each(['{}', '{"reservations":[null]}', '{"reservations":[{}]}'])(
  'offers a retry for an incomplete response %s',
  async (bad) => {
    vi.spyOn(api, 'visitReservations')
      .mockResolvedValueOnce(JSON.parse(bad))
      .mockResolvedValueOnce({ reservations: [], toHandGrosze: 0 });
    await renderVisit();
    const refresh = button(t.day.refresh + ': ' + t.products.toHandTitle);
    expect(refresh).toBeDefined();
    await act(async () => refresh!.onPress!());
    expect(controls.size).toBe(0);
  },
);

it('rechecks an incomplete handover without repeating the write on double press or retry', async () => {
  const incomplete = { reservations: [{}] } as VisitReservations;
  const read = vi
    .spyOn(api, 'visitReservations')
    .mockResolvedValueOnce(available)
    .mockResolvedValueOnce(incomplete)
    .mockResolvedValueOnce({ reservations: [{ ...row, status: 'handed' }], toHandGrosze: 0 });
  const write = vi.spyOn(api, 'reservationAction').mockResolvedValueOnce(incomplete);
  await renderVisit();
  await act(async () => button(give)!.onPress!());
  const hand = [...controls].find((c) => c.onHand)!.onHand!;
  await act(async () => {
    hand();
    hand();
  });
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => button(t.day.refresh + ' · ' + row.name)!.onPress!());
  expect(read).toHaveBeenCalledTimes(3);
  expect(write).toHaveBeenCalledTimes(1);
  expect([...controls].some((c) => c.children === t.products.toHandHanded)).toBe(true);
});

const pickup = { id: '00abcdef-1234', pickupAt: '2026-12-29', status: 'accepted' } as const;
it('keeps leading zeroes, accepts formatting only for manual entry and rejects closed collisions', () => {
  const input = '# 00ab\u00a0CDef';
  expect(matchPickup([pickup], input)).toBe(pickup);
  expect(scannedPickupCode(input)).toBeUndefined();
  expect(scannedPickupCode('00abcdef')).toBe('00ABCDEF');
  expect(
    findPickup([pickup, { ...pickup, id: '00abcdef-5678', status: 'delivered' }], input),
  ).toBeUndefined();
});

it.each(['null', '{"pickupAt":"2026-12-29","id":""}'])(
  'cannot confirm a unique pickup with an unreadable record %s',
  (bad) => {
    expect(matchPickup([pickup, JSON.parse(bad)], '00abcdef')).toBeUndefined();
  },
);

it('ignores a late menu response after a newer empty waitlist', async () => {
  const late = Promise.withResolvers<MyWaitlist>();
  vi.spyOn(api, 'myWaitlist')
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ items: [] });
  let badge = -1;
  function Menu() {
    badge = useWaitingCount(api, salon, true);
    return null;
  }
  await act(async () => root.render(createElement(Menu)));
  await readMyWaitlist(api, salon, new AbortController().signal);
  await act(async () => late.resolve({ items: [{ id: 'old' }] } as MyWaitlist));
  expect(badge).toBe(0);
});
