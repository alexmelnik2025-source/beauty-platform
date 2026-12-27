import { describe, expect, it } from 'vitest';
import type { TillClose } from '../src/api';
import { pl } from '../src/locales/pl';
import {
  cashInput,
  changedSinceClose,
  expectedParts,
  movementReady,
  otherPaymentsLine,
  parseCash,
  signed,
  tillDifference,
} from '../src/tillClose';

const closed = (counted: number, expected: number, now = expected): TillClose => ({
  date: '2026-11-06',
  currency: 'PLN',
  expectedCashGrosze: now,
  visitsCashGrosze: now,
  visitsVoucherGrosze: 0,
  visitsProductsGrosze: 0,
  vouchersCashGrosze: 0,
  otherPayments: [],
  cashInGrosze: 0,
  cashOutGrosze: 0,
  movements: [],
  close: {
    countedCashGrosze: counted,
    expectedCashGrosze: expected,
    differenceGrosze: counted - expected,
    note: null,
    nonCashChecked: false,
    closedByName: 'Anna',
    closedAt: '2026-11-06T19:00:00.000Z',
  },
  unclosedDay: null,
});

describe('"Zamknij kasę" (task 232)', () => {
  it('says whether the counted cash matches, misses or is too much', () => {
    expect(tillDifference(closed(9000, 9000).close!)).toEqual({ kind: 'matches' });
    expect(tillDifference(closed(8000, 9000).close!)).toEqual({ kind: 'missing', grosze: 1000 });
    expect(tillDifference(closed(9550, 9000).close!)).toEqual({ kind: 'surplus', grosze: 550 });
  });

  it('notices cash payments that changed after the till was counted', () => {
    expect(changedSinceClose(closed(9000, 9000))).toBe(false);
    expect(changedSinceClose(closed(9000, 9000, 18000))).toBe(true);
    expect(changedSinceClose({ ...closed(0, 0), close: null })).toBe(false);
  });

  it('reads the counted amount; empty is not an amount', () => {
    expect(parseCash('150')).toBe(15000);
    expect(parseCash(' 150,5 ')).toBe(15050);
    expect(parseCash('0')).toBe(0);
    for (const text of ['', '-5', '15,555', 'abc', '80x', '1000001']) {
      expect(parseCash(text)).toBeNull();
    }
    expect(cashInput(15000)).toBe('150');
    expect(cashInput(15005)).toBe('150,05');
    expect(parseCash(cashInput(15005))).toBe(15005);
  });

  it('reads every counted amount through the API limit, including the last grosz', () => {
    expect(parseCash('0,29')).toBe(29);
    expect(parseCash('999999.99')).toBe(99_999_999);
    expect(parseCash('1 000 000,00')).toBe(100_000_000);
    expect(parseCash(cashInput(100_000_000))).toBe(100_000_000);
    expect(parseCash('1000000.01')).toBeNull();
  });

  it('notices when the only cash payment is undone after closing', () => {
    expect(changedSinceClose(closed(1, 1, 0))).toBe(true);
    expect(tillDifference(closed(0, 0).close!)).toEqual({ kind: 'matches' });
  });

  it('shows only the cash remainder of a visit paid with a voucher and cash', () => {
    const view = { ...closed(1, 1), visitsVoucherGrosze: 4999 };
    expect(expectedParts(view)).toEqual({ kind: 'visits', visits: 1 });
  });

  it('writes a difference with its sign (task 235)', () => {
    const zl = (n: number) => `${(n / 100).toFixed(2)} zł`;
    expect(signed(1000, zl)).toBe('+10.00 zł');
    expect(signed(-550, zl)).toBe('−5.50 zł');
    expect(signed(0, zl)).toBe('0.00 zł');
  });
});

describe('"Wpłata / wypłata" (task 236)', () => {
  it('shows the parts of what should be in the till once cash was put in or taken out', () => {
    const view = closed(9000, 9000);
    expect(expectedParts(view)).toEqual({ kind: 'visits', visits: 9000 });
    const moved: TillClose = {
      ...view,
      expectedCashGrosze: 13_000,
      cashInGrosze: 5000,
      cashOutGrosze: 1000,
      movements: [
        {
          id: 'm1',
          kind: 'in',
          amountGrosze: 5000,
          note: 'Reszta',
          createdByName: 'Anna',
          createdAt: '2026-11-06T08:00:00.000Z',
        },
        {
          id: 'm2',
          kind: 'out',
          amountGrosze: 1000,
          note: 'Ręczniki',
          createdByName: 'Anna',
          createdAt: '2026-11-06T12:00:00.000Z',
        },
      ],
    };
    expect(expectedParts(moved)).toEqual({
      kind: 'withMovements',
      total: 13_000,
      visits: 9000,
      cashIn: 5000,
      cashOut: 1000,
    });
    expect(changedSinceClose(moved)).toBe(true);
  });

  it('a voucher sold for cash shows the whole sum too (task 547)', () => {
    const view: TillClose = {
      ...closed(9000, 9000),
      expectedCashGrosze: 19_000,
      vouchersCashGrosze: 10_000,
      visitsVoucherGrosze: 5000,
    };
    expect(expectedParts(view)).toEqual({
      kind: 'withMovements',
      total: 19_000,
      visits: 9000,
      cashIn: 0,
      cashOut: 0,
    });
  });

  it('needs an amount above zero and a reason', () => {
    expect(movementReady(parseCash('10'), 'Ręczniki')).toBe(true);
    expect(movementReady(parseCash('0'), 'Ręczniki')).toBe(false);
    expect(movementReady(parseCash('10x'), 'Ręczniki')).toBe(false);
    expect(movementReady(parseCash('10'), '  ')).toBe(false);
  });
});

describe('"Bez gotówki" (task 552)', () => {
  const money = (hundredths: number) => `${(hundredths / 100).toFixed(2).replace('.', ',')} zł`;

  it('lists card, BLIK, transfer and other with visits and vouchers; nothing when empty', () => {
    expect(otherPaymentsLine(closed(0, 0), pl, money)).toBeNull();
    const view: TillClose = {
      ...closed(0, 0),
      otherPayments: [
        {
          method: 'card',
          visits: 2,
          visitsGrosze: 13_000,
          productsGrosze: 0,
          vouchers: 1,
          vouchersGrosze: 5000,
          totalGrosze: 18_000,
        },
        {
          method: 'transfer',
          visits: 0,
          visitsGrosze: 0,
          productsGrosze: 0,
          vouchers: 1,
          vouchersGrosze: 8000,
          totalGrosze: 8000,
        },
      ],
    };
    expect(otherPaymentsLine(view, pl, money)).toBe(
      'Bez gotówki — sprawdź z terminalem i kontem: Karta 180,00 zł (wizyty: 2, karty podarunkowe: 1) · Przelew 80,00 zł (karty podarunkowe: 1)',
    );
  });

  it('shows no empty brackets for an order collected from the shop', () => {
    const view: TillClose = {
      ...closed(0, 0),
      otherPayments: [
        {
          method: 'other',
          visits: 0,
          visitsGrosze: 0,
          productsGrosze: 11_470,
          vouchers: 0,
          vouchersGrosze: 0,
          totalGrosze: 11_470,
        },
      ],
    };
    expect(otherPaymentsLine(view, pl, money)).toBe(
      'Bez gotówki — sprawdź z terminalem i kontem: Inna 114,70 zł',
    );
  });
});
