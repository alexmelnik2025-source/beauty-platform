import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type StaffStatement, type VisitReservations } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { MyStatementSection } from '../src/screens/MyStatementSection';
import { statementLabels } from '../src/screens/myStatementLabels';
import { ToHandSection } from '../src/screens/ToHandSection';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { formatPrice } from '../src/day';

type Control = {
  accessibilityLabel?: string;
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
  Card: ({ children }: Control) => children,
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
  onHanded.mockClear();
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
const onHanded = vi.fn();
async function renderVisit(prepare?: () => Promise<void>, appointmentId = 'visit') {
  await act(async () =>
    root.render(
      createElement(ToHandSection, {
        api,
        salon,
        t,
        locale: 'ru',
        appointmentId,
        prepare,
        timeZone: 'Europe/Warsaw',
        visit: {
          date: '2026-12-29',
          time: '10:00',
          customer: null,
          staff: { id: 's', displayName: 'Sam' },
        },
        canChange: true,
        completed: true,
        onHanded,
      }),
    ),
  );
}

async function handTwice() {
  await act(async () => button(give)!.onPress!());
  const hand = [...controls].find((c) => c.onHand)!.onHand!;
  await act(async () => {
    hand();
    hand();
  });
}

it('does not send a sale when preparation finishes after leaving the visit', async () => {
  const pending = Promise.withResolvers<void>();
  const prepare = vi.fn(() => pending.promise);
  vi.spyOn(api, 'visitReservations').mockResolvedValue(available);
  const write = vi.spyOn(api, 'reservationAction').mockResolvedValue(available);
  await renderVisit(prepare);
  await handTwice();
  expect(prepare).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => pending.resolve());
  expect(write).not.toHaveBeenCalled();
});

it('keeps another visit usable while the first write finishes', async () => {
  const pending = Promise.withResolvers<VisitReservations>();
  vi.spyOn(api, 'visitReservations').mockResolvedValue(available);
  const write = vi
    .spyOn(api, 'reservationAction')
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(available);
  await renderVisit();
  await handTwice();
  await renderVisit(undefined, 'other');
  await handTwice();
  await act(async () =>
    pending.resolve({ reservations: [{ ...row, status: 'handed' }], toHandGrosze: 0 }),
  );
  expect(write.mock.calls.map((call) => call[2])).toEqual(['visit', 'other']);
  expect(onHanded).not.toHaveBeenCalled();
});

it('verifies a missing handover before reporting success and deduplicates retry taps', async () => {
  const read = vi
    .spyOn(api, 'visitReservations')
    .mockResolvedValueOnce(available)
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue({ reservations: [{ ...row, status: 'handed' }], toHandGrosze: 0 });
  const write = vi
    .spyOn(api, 'reservationAction')
    .mockResolvedValue({ reservations: [], toHandGrosze: 0 });
  await renderVisit();
  await handTwice();
  expect(onHanded).not.toHaveBeenCalled();
  const refresh = button(t.day.refresh + ' · ' + row.name)!.onPress!;
  await act(async () => {
    refresh();
    refresh();
  });
  expect(read).toHaveBeenCalledTimes(3);
  expect(write).toHaveBeenCalledTimes(1);
  expect(onHanded).toHaveBeenCalledTimes(1);
});

it.each([{ name: ' ' }, { quantity: 0 }, { id: '  ' }])(
  'rejects unusable reservations %j',
  async (patch) => {
    vi.spyOn(api, 'visitReservations').mockResolvedValue({
      ...available,
      reservations: [{ ...row, ...patch }],
    });
    await renderVisit();
    expect(button(t.day.refresh + ': ' + t.products.toHandTitle)).toBeDefined();
  },
);

it('lets large prices and totals wrap without changing spoken amounts', async () => {
  const totalGrosze = 123456789;
  vi.spyOn(api, 'visitReservations').mockResolvedValue({
    reservations: [{ ...row, totalGrosze }],
    toHandGrosze: totalGrosze,
  });
  await renderVisit();
  const amount = formatPrice(totalGrosze, 'PLN', 'ru');
  for (const label of [amount, fill(t.products.toHandTotal, { amount })]) {
    expect([...controls].find((c) => c.accessibilityLabel === label)?.children).toContain('\u200b');
  }
});

it('offers a retry for an empty statement response and ignores a late retry after departure', async () => {
  const pending = Promise.withResolvers<StaffStatement>();
  const read = vi
    .spyOn(api, 'myStatement')
    .mockResolvedValueOnce(JSON.parse('null'))
    .mockReturnValueOnce(pending.promise);
  await act(async () =>
    root.render(
      createElement(MyStatementSection, {
        api,
        t,
        locale: 'ru',
        today: '2026-12-31',
        orgId: 'o',
        locationId: 'l',
      }),
    ),
  );
  const retry = button(statementLabels.ru.title + ', ' + t.retry);
  expect(retry).toBeDefined();
  await act(async () => {
    retry!.onPress!();
    retry!.onPress!();
  });
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => root.render(null));
  expect(read.mock.calls[1]?.[3]?.aborted).toBe(true);
  await act(async () => pending.reject(new Error()));
  expect(controls.size).toBe(0);
});
