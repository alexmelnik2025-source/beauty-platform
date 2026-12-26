import { expect, it } from '@jest/globals';
import { DICTIONARIES } from '../src/i18n';
import { quantity, fiscalReport, shiftLabel, settlementFailure } from '../src/settlement';
import { ApiError, type Shift } from '../src/api';

it('keeps the shift action precise at one, few and many missing visits', () => {
  const t = DICTIONARIES.pl;
  const row: Shift = {
    id: 'a',
    name: 'Anna',
    snapshot: '1',
    settled: false,
    visits: [],
    missing: 1,
    cashGrosze: 0,
    cardGrosze: 0,
    clients: 1,
    totalGrosze: 0,
    tipsOutGrosze: 0,
  };
  expect(shiftLabel(row, 'pl', t)).toBe('Zakończ zmianę · zaznacz 1 wizytę');
  expect(shiftLabel({ ...row, missing: 2 }, 'pl', t)).toContain('2 wizyty');
  expect(shiftLabel({ ...row, missing: 12 }, 'pl', t)).toContain('12 wizyt');
  expect(shiftLabel({ ...row, missing: 0 }, 'pl', t)).toBe('Zakończ zmianę');
  expect(quantity(8, 'pl', t)).toBe('8 klientów');
  expect(quantity(22, 'uk', DICTIONARIES.uk)).toBe('22 клієнти');
  expect(quantity(21, 'ru', DICTIONARIES.ru)).toBe('21 клиент');
  expect(quantity(1, 'en', DICTIONARIES.en)).toBe('1 client');
});
it('keeps zeroes, validates the optional fiscal breakdown in pennies and drops hidden fields', () => {
  expect(fiscalReport('0', false, '12', '3')).toEqual({ totalGrosze: 0 });
  expect(fiscalReport('1 260,10', true, '1200.1', '60')).toEqual({
    totalGrosze: 126010,
    servicesGrosze: 120010,
    productsGrosze: 6000,
  });
  expect(fiscalReport('1', true, '1', '')).toBeNull();
  expect(fiscalReport('1', true, '1', '0.01')).toBeNull();
  expect(fiscalReport('', false, '', '')).toBeNull();
  expect(fiscalReport('1,001', false, '', '')).toBeNull();
});

it('allows corrections only for rejected writes and scopes voucher errors to the code', () => {
  const invalid = new ApiError(400, '', 'VALIDATION_ERROR', [
    { path: 'voucherCode', message: 'Too long' },
  ]);
  expect(settlementFailure(invalid, false)).toBe('voucher');
  expect(settlementFailure(new ApiError(409, '', 'VOUCHER_BALANCE'), false)).toBe('voucher');
  expect(settlementFailure(new ApiError(400, '', 'VALIDATION_ERROR'), false)).toBe('input');
  expect(settlementFailure(invalid, true)).toBe('refresh');
});

it('requires fresh totals after a lost response, stale version or failed reread', () => {
  for (const failure of [
    new Error(),
    new ApiError(200, 'Invalid JSON'),
    new ApiError(409, '', 'VERSION_CONFLICT'),
    new ApiError(503, ''),
  ]) {
    expect(settlementFailure(failure, false)).toBe('refresh');
  }
  expect(settlementFailure(new ApiError(409, '', 'VOUCHER_BALANCE'), true)).toBe('refresh');
});

it('accepts Arabic keyboard digits in all fiscal amounts without changing the cash limit', () => {
  expect(fiscalReport('١ ٢٣٤٫٠١', true, '۱۲۳۴.۰۰', '٠,٠١')).toEqual({
    totalGrosze: 123401,
    servicesGrosze: 123400,
    productsGrosze: 1,
  });
  expect(fiscalReport('١ ٢٣٤ ٥٦٧٫٨٩', false, '', '')).toBeNull();
});
