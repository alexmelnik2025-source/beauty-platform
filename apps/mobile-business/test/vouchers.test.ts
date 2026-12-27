import { describe, expect, it } from 'vitest';
import { ApiError, type GiftVoucherDetails, type GiftVoucherList } from '../src/api';
import { pl } from '../src/locales/pl';
import {
  endsSoon,
  newestSale,
  paymentListed,
  saleListed,
  uncertainVoucherWrite,
  parseValidUntil,
  printedCode,
  visitVoucherAmount,
  visitVoucherLeft,
  voucherErrorText,
  voucherLine,
  voucherStatus,
  voucherCheckLink,
  voucherText,
} from '../src/vouchers';

const nbsp = (s: string) => s.replace(/\s/g, ' ');

describe('gift vouchers in the business app (task 492)', () => {
  it('says what is left and until when', () => {
    expect(
      nbsp(
        voucherLine(
          { balanceGrosze: 8000, amountGrosze: 20000, validUntil: '2026-12-31' },
          pl,
          'PLN',
          'pl',
        ),
      ),
    ).toBe('Zostało 80,00 zł z 200,00 zł · Ważna do czwartek, 31 grudnia');
    expect(
      nbsp(
        voucherLine({ balanceGrosze: 0, amountGrosze: 5000, validUntil: null }, pl, 'PLN', 'pl'),
      ),
    ).toBe('Zostało 0,00 zł z 50,00 zł · Bez terminu ważności');
  });

  it('names the status', () => {
    expect(voucherStatus({ status: 'active' }, pl)).toBe('Ważna');
    expect(voucherStatus({ status: 'cancelled' }, pl)).toBe('Anulowana');
  });

  it('explains the voucher errors', () => {
    expect(voucherErrorText(new ApiError(409, 'x', 'VOUCHER_BALANCE'), pl)).toBe(
      pl.vouchers.errorBalance,
    );
    expect(voucherErrorText(new ApiError(404, 'x', 'NOT_FOUND'), pl)).toBe(pl.vouchers.notFound);
    expect(voucherErrorText(new ApiError(500, 'x', 'INTERNAL'), pl)).toBe(pl.error.generic);
  });

  it('reads the last day', () => {
    expect(parseValidUntil('')).toBeNull();
    expect(parseValidUntil(' 2026-12-31 ')).toBe('2026-12-31');
    expect(parseValidUntil('2026-02-30')).toBeUndefined();
    expect(parseValidUntil('31.12.2026')).toBeUndefined();
  });
});

describe('"Sprawdź, ile zostało" in "Wyślij kartę podarunkową" (task 539)', () => {
  it('ends the message with the salon page that shows what is left', () => {
    const link = voucherCheckLink('https://example.com/pl/b/gestalt', 'ABCD2345');
    expect(link).toBe('https://example.com/pl/b/gestalt?bon=ABCD2345');
    expect(
      voucherText(
        {
          code: 'ABCD2345',
          amountGrosze: 5000,
          balanceGrosze: 5000,
          recipient: null,
          validUntil: null,
        },
        'Gestalt',
        pl,
        'PLN',
        'pl',
        link,
      )
        .split('\n')
        .at(-1),
    ).toBe('Sprawdź, ile zostało: https://example.com/pl/b/gestalt?bon=ABCD2345');
  });
});

describe('"Wyślij kartę podarunkową" (task 497)', () => {
  it('writes the voucher as a message: salon, amount, for whom, code, last day', () => {
    expect(
      nbsp(
        voucherText(
          {
            code: 'ABCD2345',
            amountGrosze: 20000,
            balanceGrosze: 20000,
            recipient: 'Jan',
            validUntil: '2026-12-31',
          },
          'Gestalt Barbershop',
          pl,
          'PLN',
          'pl',
        ),
      ),
    ).toBe(
      'Karta podarunkowa — Gestalt Barbershop Kwota: 200,00 zł Dla: Jan Kod: ABCD-2345 Ważna do czwartek, 31 grudnia',
    );
    expect(
      voucherText(
        {
          code: 'ABCD2345',
          amountGrosze: 5000,
          balanceGrosze: 2000,
          recipient: null,
          validUntil: null,
        },
        'Gestalt',
        pl,
        'PLN',
        'pl',
      ).split('\n'),
    ).toEqual([
      'Karta podarunkowa — Gestalt',
      'Zostało 20,00\u00a0zł z 50,00\u00a0zł',
      'Kod: ABCD-2345',
      'Bez terminu ważności',
    ]);
  });
});

describe('"Wkrótce wygasa" (task 501)', () => {
  const until = '2026-12-19';
  it('marks the valid vouchers that end by the day the API gives', () => {
    expect(endsSoon({ status: 'active', validUntil: '2026-12-19' }, until)).toBe(true);
    expect(endsSoon({ status: 'active', validUntil: '2026-11-19' }, until)).toBe(true);
    expect(endsSoon({ status: 'active', validUntil: '2026-12-20' }, until)).toBe(false);
    expect(endsSoon({ status: 'active', validUntil: null }, until)).toBe(false);
    expect(endsSoon({ status: 'used', validUntil: '2026-12-01' }, until)).toBe(false);
    expect(endsSoon({ status: 'expired', validUntil: '2026-11-01' }, until)).toBe(false);
  });
});

describe('"Zapłać kartą podarunkową" in the visit card (task 542)', () => {
  it('starts with what is left to pay for the visit', () => {
    expect(visitVoucherAmount(9000, 0)).toBe('90');
    expect(visitVoucherAmount(9000, 4050)).toBe('49,50');
    expect(visitVoucherAmount(9000, 9000)).toBe('');
    expect(visitVoucherAmount(9000, 10000)).toBe('');
    expect(visitVoucherAmount(null, 0)).toBe('');
  });

  it('says what is left to pay after the vouchers (task 545)', () => {
    expect(visitVoucherLeft(9000, 5000)).toBe(4000);
    expect(visitVoucherLeft(9000, 9000)).toBe(0);
    expect(visitVoucherLeft(9000, 12000)).toBe(0);
    expect(visitVoucherLeft(9000, 0)).toBeNull();
    expect(visitVoucherLeft(null, 5000)).toBeNull();
  });

  it.each([
    { paid: 4999, due: 1, input: '0,01' },
    { paid: 5000, due: 0, input: '' },
    { paid: 5001, due: 0, input: '' },
    { paid: 0, due: null, input: '50' },
  ])(
    'shows the balance and next payment field after $paid grosze in vouchers',
    ({ paid, due, input }) => {
      expect(visitVoucherLeft(5000, paid)).toBe(due);
      expect(visitVoucherAmount(5000, paid)).toBe(input);
    },
  );

  it('writes the code as printed on the voucher', () => {
    expect(printedCode('ABCDEFGH')).toBe('ABCD-EFGH');
  });
});

describe('an unfinished sale or payment', () => {
  const list = (...rows: [id: string, amountGrosze: number][]) =>
    ({ vouchers: rows.map(([id, amountGrosze]) => ({ id, amountGrosze })) }) as GiftVoucherList;
  const attempt = { request: '', key: 'k', amountGrosze: 20000 };

  it('is found in the list by a newer voucher of the same amount', () => {
    const before = list(['other', 5000], ['old', 20000]);
    const lost = { ...attempt, priorSale: newestSale(before, 20000) };
    expect(saleListed(before, lost)).toBe(false);
    expect(saleListed(list(['cheap', 100], ['other', 5000], ['old', 20000]), lost)).toBe(false);
    expect(saleListed(list(['new', 20000], ['other', 5000], ['old', 20000]), lost)).toBe(true);
    const first = { ...attempt, priorSale: newestSale(list(), 20000) };
    expect(saleListed(list(), first)).toBe(false);
    expect(saleListed(list(['new', 20000]), first)).toBe(true);
    // The list was not loaded before the sale: only the person can tell.
    const unknown = { ...attempt, priorSale: newestSale(null, 20000) };
    expect(saleListed(list(['new', 20000]), unknown)).toBe(false);
  });

  it('is found in the history even when the payment was undone, but not a payment of a visit', () => {
    const lost = { ...attempt, amountGrosze: 5000, priorIds: ['old'] };
    const use = (over: object) => [{ amountGrosze: 5000, ...over }] as GiftVoucherDetails['uses'];
    expect(paymentListed(use({ id: 'old' }), lost)).toBe(false);
    expect(paymentListed(use({ id: 'new', appointmentId: 'visit' }), lost)).toBe(false);
    expect(paymentListed(use({ id: 'new', amountGrosze: 4000 }), lost)).toBe(false);
    expect(paymentListed(use({ id: 'new' }), lost)).toBe(true);
    expect(paymentListed(use({ id: 'new', undoneDate: '2026-12-01' }), lost)).toBe(true);
  });

  it('is not refused by an answer about its own key', () => {
    for (const code of ['REQUEST_IN_PROGRESS', 'CONFLICT'])
      expect(uncertainVoucherWrite(new ApiError(409, '', code))).toBe(true);
    expect(uncertainVoucherWrite(new ApiError(409, '', 'VOUCHER_BALANCE'))).toBe(false);
  });
});
