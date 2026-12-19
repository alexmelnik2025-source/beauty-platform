import { expect, it } from '@jest/globals';
import { margin, productFields, serialize } from '../src/screens/productFormModel';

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
