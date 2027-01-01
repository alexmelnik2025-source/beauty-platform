import { expect, it, vi } from 'vitest';
import type { AppointmentDetail, CounterProduct, TillClose } from '../src/api';
import { checkoutAmounts, settleVisit, VisitAmountChanged } from '../src/checkout';
import {
  cartLines,
  cartTotal,
  changeCount,
  keepChoice,
  saleBody,
  STREET,
} from '../src/counterSale';
import { changedSinceClose, parseCash, requireTillReport, tillDifference } from '../src/tillClose';

const oil: CounterProduct = {
  id: 'oil',
  name: 'Oil',
  priceGrosze: 101,
  available: 1,
  barcode: null,
  catalogProductId: null,
};

it('removes the last piece twice without creating a negative sale or restoring it on refresh', () => {
  const cart = changeCount(changeCount({ oil: 1 }, oil, -1), oil, -1);
  expect(cart).toEqual({});
  const lines = cartLines(keepChoice(cart, [oil]), [oil]);
  expect(cartTotal(lines)).toEqual({ pieces: 0, amountGrosze: 0 });
  expect(saleBody(lines, STREET, 'cash', null, false).items).toEqual([]);
});

it('drops fractional quantities even when stock would round them down to a whole piece', () => {
  const sample = { ...oil, id: 'sample', priceGrosze: 0 };
  const lines = cartLines({ oil: 1.5, sample: 1 }, [oil, sample]);
  expect(cartTotal(lines)).toEqual({ pieces: 1, amountGrosze: 0 });
  expect(saleBody(lines, STREET, 'card', null, false).items).toEqual([
    { productId: 'sample', quantity: 1, unitPriceGrosze: 0, available: 1 },
  ]);
});

const date = '2026-12-31';
const closed = {
  date,
  currency: 'PLN',
  expectedCashGrosze: 0,
  visitsCashGrosze: 0,
  visitsVoucherGrosze: 0,
  visitsProductsGrosze: 0,
  vouchersCashGrosze: 0,
  otherPayments: [],
  cashInGrosze: 0,
  cashOutGrosze: 0,
  movements: [],
  unclosedDay: null,
  close: {
    countedCashGrosze: 0,
    expectedCashGrosze: 0,
    differenceGrosze: 0,
    note: null,
    nonCashChecked: false,
    closedByName: 'Anna',
    closedAt: '2026-12-31T19:00:00Z',
  },
} satisfies TillClose;

it('accepts a zero close without sales but rejects a fractional grosz even when the difference balances', () => {
  expect(requireTillReport(closed, date).close).toEqual(closed.close);
  const close = { ...closed.close, countedCashGrosze: 0.5, differenceGrosze: 0.5 };
  expect(() => requireTillReport({ ...closed, close }, date)).toThrow('Invalid till report');
});

it('preserves the original shortage after a cash refund leaves only a withdrawal for the day', () => {
  const refund = requireTillReport(
    {
      ...closed,
      expectedCashGrosze: -101,
      cashOutGrosze: 101,
      movements: [
        {
          id: 'out',
          kind: 'out',
          amountGrosze: 101,
          note: 'Change',
          createdByName: 'Anna',
          createdAt: '2026-12-31T18:00:00Z',
        },
      ],
      close: {
        ...closed.close,
        countedCashGrosze: 99,
        expectedCashGrosze: 100,
        differenceGrosze: -1,
      },
    },
    date,
  );
  expect(changedSinceClose(refund)).toBe(true);
  expect(tillDifference(refund.close!)).toEqual({ kind: 'missing', grosze: 1 });
  expect(parseCash('-1,01')).toBeNull();
});

const visit = {
  id: 'v',
  version: 3,
  status: 'completed',
  priceGrosze: 100,
  productsGrosze: 101,
  tipGrosze: 0,
} as AppointmentDetail;

function paymentApi() {
  return {
    appointment: vi.fn(),
    setStatus: vi.fn(),
    setTip: vi.fn(),
    setPaid: vi.fn(),
    checkout: vi.fn(),
  };
}

it('stops the second transfer tap when its read sees the first payment', async () => {
  const api = paymentApi();
  const paid = { ...visit, version: 4, paidAt: '2026-12-31T17:00:00Z' };
  const saved = vi.fn();
  const pay = () =>
    settleVisit(api, 'o', 'l', visit, { dueGrosze: 201, method: 'transfer', tipGrosze: 0 }, saved);
  const secondRead = Promise.withResolvers<AppointmentDetail>();
  api.appointment.mockResolvedValueOnce(visit).mockReturnValueOnce(secondRead.promise);
  api.setPaid.mockResolvedValue(paid);
  const first = pay();
  const second = pay();
  await expect(first).resolves.toEqual(paid);
  secondRead.resolve(paid);
  await expect(second).rejects.toBeInstanceOf(VisitAmountChanged);
  expect(saved).toHaveBeenCalledWith(paid);
  expect(api.setPaid).toHaveBeenCalledTimes(1);
});

it('stops a transfer when the last product is returned while the tip is being saved', async () => {
  const api = paymentApi();
  const saved = vi.fn();
  const returned = { ...visit, version: 4, productsGrosze: 0, tipGrosze: 1 };
  api.appointment.mockResolvedValue(visit);
  api.setTip.mockResolvedValue(returned);
  await expect(
    settleVisit(api, 'o', 'l', visit, { dueGrosze: 201, method: 'transfer', tipGrosze: 1 }, saved),
  ).rejects.toBeInstanceOf(VisitAmountChanged);
  expect(saved).toHaveBeenCalledWith(returned);
  expect(api.setPaid).not.toHaveBeenCalled();
});

it('rejects a one-grosz voucher overpayment even when a fractional tip brings the total back to zero', () => {
  expect(checkoutAmounts(100, 101, '0,01', 99, '0.01', 102)).toMatchObject({
    due: -1,
    tip: 1,
    total: 0,
    validDiscount: false,
  });
});
