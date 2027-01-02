import { expect, it, jest } from '@jest/globals';
import type { BusinessApi, DayNet } from '../src/api';
import { formatPrice } from '../src/day';
import { minus, readDayNet, result } from '../src/dayNet';

const money = (amount: number) => formatPrice(amount, 'PLN', 'pl');

it('keeps a refund and reversed commission on their own date next to an empty day', async () => {
  const reports = {
    '2026-12-31': {
      date: '2026-12-31',
      payments: [
        { method: 'card', amountGrosze: -101 },
        { method: 'cash', amountGrosze: 99 },
      ],
      revenueGrosze: -2,
      commissionGrosze: -1,
      netGrosze: -1,
    },
    '2027-01-01': {
      date: '2027-01-01',
      payments: [],
      revenueGrosze: 0,
      commissionGrosze: 0,
      netGrosze: 0,
    },
  } satisfies Record<
    string,
    Pick<DayNet, 'date' | 'payments' | 'revenueGrosze' | 'commissionGrosze' | 'netGrosze'>
  >;
  const authed = jest.fn(async (_method: string, path: string) => {
    const date = new URL(path, 'https://example.test').searchParams.get('date');
    return reports[date as keyof typeof reports];
  });
  const api = { authed } as unknown as BusinessApi;
  const salon = { orgId: 'o', locationId: 'l' };
  const [refund, empty] = await Promise.all([
    readDayNet(api, salon, '2026-12-31'),
    readDayNet(api, salon, '2027-01-01'),
  ]);
  if (!refund || !empty) throw new Error('Both dates have reports');
  expect(refund.payments.map((payment) => result(payment.amountGrosze, money))).toEqual([
    '−\u00a01,01\u00a0zł',
    '0,99\u00a0zł',
  ]);
  expect(minus(refund.commissionGrosze, money)).toBe('+\u00a00,01\u00a0zł');
  expect(result(refund.netGrosze, money)).toBe('−\u00a00,01\u00a0zł');
  expect(empty.payments).toEqual([]);
  expect(minus(empty.commissionGrosze, money)).toBe('0,00\u00a0zł');
  expect(result(empty.netGrosze, money)).toBe('0,00\u00a0zł');
});
