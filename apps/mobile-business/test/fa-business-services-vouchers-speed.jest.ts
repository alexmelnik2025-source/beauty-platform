import { afterEach, expect, it, jest } from '@jest/globals';
import type { GiftVoucher, GiftVoucherList, ServiceList } from '../src/api';
import type { Rule } from '../src/happyHours';
import { catalogServices, promotionList, promotionRows } from '../src/screens/HappyHoursScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { replaceVoucher, voucherLists } from '../src/screens/VouchersScreen';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/screens/VisitVoucherSection', () => ({}));
afterEach(() => {
  jest.useRealTimers();
});

const salon = { orgId: 'o', locationId: 'l' } as SalonChoice;
const voucher = {
  id: 'a',
  status: 'active',
  balanceGrosze: 5000,
  validUntil: '2027-01-15',
} as GiftVoucher;
const other = { ...voucher, id: 'b', validUntil: null };
const list: GiftVoucherList = {
  vouchers: [voucher, other],
  activeBalanceGrosze: 10000,
  expiringSoon: { until: '2027-01-31', count: 1, balanceGrosze: 5000 },
};

it('shares fresh reads only within one selection, then expires them', async () => {
  jest.useFakeTimers();
  const services = jest.fn(async (): Promise<ServiceList> => []);
  const hours = jest.fn(async () => ({ rules: [] }));
  const vouchers = jest.fn(async () => list);
  const open = (selection: string) =>
    Promise.all([
      catalogServices.read(salon, services, selection),
      promotionList.read(salon, hours, selection),
      voucherLists.read(salon, vouchers, selection),
    ]);
  await Promise.all([open('1'), open('1')]);
  await open('1');
  for (const read of [services, hours, vouchers]) expect(read).toHaveBeenCalledTimes(1);
  await open('2');
  jest.advanceTimersByTime(60001);
  await open('2');
  for (const read of [services, hours, vouchers]) expect(read).toHaveBeenCalledTimes(3);
});

it('keeps the saved service when a superseded request resolves late', async () => {
  let finish!: (rows: ServiceList) => void;
  const pending = catalogServices.read(
    salon,
    () =>
      new Promise<ServiceList>((resolve) => {
        finish = resolve;
      }),
    'new',
  );
  const saved = [{ id: 'a', active: false }] as ServiceList;
  catalogServices.set(salon, saved, 'new');
  finish([]);
  await pending;
  expect(await catalogServices.read(salon, async () => [], 'new')).toBe(saved);
});

it('changes only one voucher and adjusts both totals for payments, expiry, cancellation and undo', () => {
  const paid = replaceVoucher(list, { ...voucher, balanceGrosze: 3000 });
  expect(paid.vouchers[1]).toBe(other);
  expect(paid.activeBalanceGrosze).toBe(8000);
  expect(paid.expiringSoon).toMatchObject({ count: 1, balanceGrosze: 3000 });
  const extended = replaceVoucher(paid, { ...voucher, validUntil: null });
  expect(extended.expiringSoon).toMatchObject({ count: 0, balanceGrosze: 0 });
  const cancelled = replaceVoucher(extended, { ...voucher, status: 'cancelled' });
  expect(cancelled.activeBalanceGrosze).toBe(5000);
  expect(replaceVoucher(cancelled, voucher)).toEqual(list);
  expect(replaceVoucher(list, { ...voucher, id: 'unknown' })).toBe(list);
});

it('keeps promotion keys after a removal and reissued ids, distinguishing duplicates', () => {
  const rule: Rule = {
    id: '1',
    kind: 'hours',
    weekdays: [1],
    start: '10:00',
    end: '11:00',
    lastMinuteHours: null,
    discountPercent: 10,
    staffIds: [],
    serviceIds: [],
  };
  const before = promotionRows([{ ...rule, discountPercent: 20 }, rule, { ...rule, id: '2' }]);
  const after = promotionRows([
    { ...rule, id: '3' },
    { ...rule, id: '4' },
  ]);
  expect(after.map((row) => row.rowKey)).toEqual(before.slice(1).map((row) => row.rowKey));
  expect(after[0]!.rowKey).not.toBe(after[1]!.rowKey);
});
