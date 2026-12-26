import { expect, it, jest } from '@jest/globals';
import { ApiError, type BusinessApi, type VatSettings } from '../src/api';
import { wrapAmount } from '../src/day';
import { minus, readDayNet, result, vatChange, vatRateText } from '../src/dayNet';
import { percentOf } from '../src/screens/dayNetWords';

const unset: VatSettings = {
  configured: false,
  vatPayer: null,
  serviceVatPercent: 8,
  productVatPercent: 23,
  serviceCommissionBase: 'gross',
  productCommissionBase: 'gross',
  firstDay: true,
};
const saved: VatSettings = { ...unset, configured: true, vatPayer: true };
const rates = { vatPayer: true, serviceVatPercent: 8, productVatPercent: 23 };

it('writes subtracted amounts and losses with one minus', () => {
  const money = (n: number) => n / 100 + ' zł';
  expect([2805, 0, -100].map((n) => minus(n, money))).toEqual([
    '−\u00a028.05 zł',
    '0 zł',
    '+\u00a01 zł',
  ]);
  expect([4695, 0, -4695].map((n) => result(n, money))).toEqual([
    '46.95 zł',
    '0 zł',
    '−\u00a046.95 zł',
  ]);
});

it('offers saving only what changes the settings', () => {
  expect(vatChange(unset, {})).toBeNull();
  // The first answer sends the rates shown on the form.
  expect(vatChange(unset, { vatPayer: true })).toEqual({ body: rates, invalid: [] });
  expect(vatChange(unset, { vatPayer: false })).toEqual({ body: { vatPayer: false }, invalid: [] });
  expect(vatChange(saved, {})).toBeNull();
  expect(vatChange(saved, { vatPayer: true, serviceVatPercent: '8,0' })).toBeNull();
  expect(vatChange(saved, { productCommissionBase: 'net', serviceVatPercent: '5,5' })).toEqual({
    body: { ...rates, productCommissionBase: 'net', serviceVatPercent: 5.5 },
    invalid: [],
  });
  // Edits of hidden fields are neither saved nor offered.
  expect(vatChange({ ...saved, vatPayer: false }, { serviceVatPercent: '9' })).toBeNull();
  expect(vatChange(saved, { vatPayer: false, serviceVatPercent: 'x' })?.body).toEqual({
    vatPayer: false,
  });
});

it('never sends a commission base nobody touched: another phone may have changed it', () => {
  expect(vatChange(saved, { productVatPercent: '8' })?.body).toEqual({
    ...rates,
    productVatPercent: 8,
  });
});

it('says what a percent was counted from, or nothing when a period has both', () => {
  expect(percentOf(40, undefined, 'ru')).toBe('40%');
  expect(percentOf(40, 'net', 'ru')).toBe('40% от цены без VAT');
  expect(percentOf(40, 'mixed', 'ru')).toBeNull();
  expect(percentOf(null, 'net', 'ru')).toBeNull();
});

it('lets an amount wrap between its parts only', () => {
  expect(wrapAmount('−\u00a01\u00a0274,50\u00a0EUR')).toBe('−\u00a01\u00a0\u200b274,50 EUR');
  expect(wrapAmount('138,50\u00a0zł\u00a0›')).toBe('138,50 zł\u00a0›');
});

it('asks for both rates of a VAT payer', () => {
  const abroad = { ...unset, serviceVatPercent: null, productVatPercent: null };
  expect(vatRateText(abroad, {}, 'serviceVatPercent', 'ru')).toBe('');
  expect(vatChange(abroad, { vatPayer: true })?.invalid).toEqual([
    'serviceVatPercent',
    'productVatPercent',
  ]);
  for (const typed of ['', '101', '8,15', '-1'])
    expect(vatChange(saved, { productVatPercent: typed })?.invalid).toEqual(['productVatPercent']);
  expect(vatRateText({ ...saved, serviceVatPercent: 8.1 }, {}, 'serviceVatPercent', 'ru')).toBe(
    '8,1',
  );
});

it('falls back to the earlier summary only on a server without the report', async () => {
  const authed = jest.fn<() => Promise<unknown>>();
  const read = () =>
    readDayNet({ authed } as unknown as BusinessApi, { orgId: 'o', locationId: 'l' }, '2026-12-25');
  authed.mockRejectedValueOnce(new ApiError(404, 'none'));
  expect(await read()).toBeNull();
  expect(authed).toHaveBeenCalledWith(
    'GET',
    '/v1/organizations/o/locations/l/reports/day-net?date=2026-12-25',
  );
  authed.mockRejectedValueOnce(new ApiError(403, 'no'));
  await expect(read()).rejects.toThrow('no');
});
