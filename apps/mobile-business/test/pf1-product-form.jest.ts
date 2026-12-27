import { expect, it } from '@jest/globals';
import {
  margin,
  productFields,
  purchaseNet,
  serialize,
  withoutVat,
} from '../src/screens/productFormModel';

it('computes margin from the sale price without rounding money or dividing by zero', () => {
  expect(margin('120', '66')).toEqual({ value: 5400, percent: 45 });
  expect(margin('0', '1')).toBeNull();
  expect(margin('10', '')).toBeNull();
  expect(margin('1,25', '1,50')).toEqual({ value: -25, percent: -20 });
});
it('keeps variant codes, quantities, photo order and original price across draft edits', () => {
  const form = {
    ...productFields(),
    name: 'Clay',
    price: '12,50',
    compare: '16',
    photoIds: ['b', 'a'],
    variants: [
      {
        label: '50 ml',
        priceGrosze: 1250,
        stockQuantity: 0,
        ean: '0720171984953',
        sku: 'L',
        photoId: 'a',
      },
    ],
  };
  const draft = serialize(form, 'draft');
  expect(draft).toMatchObject({
    compareAtPriceGrosze: 1600,
    priceGrosze: 1250,
    photoIds: ['b', 'a'],
    variants: form.variants,
  });
  expect(serialize(productFields(draft), 'active')).toEqual({ ...draft, status: 'active' });
  expect(serialize({ ...form, track: false }, 'active').variants[0]?.stockQuantity).toBeNull();
});

it('takes VAT off the sale price and off a typed purchase price with VAT', () => {
  // 150 is 121.95 without 23%; 73.80 with VAT is the same purchase as 60 without it.
  const earned = { value: 6195, percent: 51 };
  expect(margin('150', '60', 23)).toEqual(earned);
  expect(margin('150', '73,80', 23, true)).toEqual(earned);
  // A salon that does not pay VAT takes nothing off, even with an old switch left on.
  expect(margin('150', '60', null)).toEqual({ value: 9000, percent: 60 });
  expect(margin('150', '60', null, true)).toEqual({ value: 9000, percent: 60 });
  expect(withoutVat(10850, 8.5)).toBe(10000);
});
it('saves the purchase price without VAT, however often the switch is turned', () => {
  for (const variant of [purchaseNet('', true, 23), purchaseNet(' ', false, 23)])
    expect(variant).toBeNull();
  expect(purchaseNet('abc', true, 23)).toBeUndefined();
  for (let grosze = 0; grosze <= 20000; grosze += 7) {
    const typed = (grosze / 100).toFixed(2);
    for (let turn = 0; turn < 4; turn++) {
      expect(purchaseNet(typed, false, 23)).toBe(grosze);
      expect(purchaseNet(typed, true, 23)).toBe(Math.round(grosze / 1.23));
    }
  }
  const form = { ...productFields(), name: 'Clay', price: '150', cost: '73,80', costHasVat: true };
  const saved = serialize(form, 'draft', 23);
  expect(saved.purchasePriceGrosze).toBe(6000);
  // Opened again it is the price without VAT, and saving it again changes nothing.
  const reopened = productFields(saved);
  expect(reopened).toMatchObject({ cost: '60', costHasVat: false });
  expect(serialize(reopened, 'draft', 23)).toEqual(saved);
});
