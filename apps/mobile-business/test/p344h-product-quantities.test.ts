import { expect, it } from 'vitest';
import { pickupQuantity } from '../src/screens/pickupQuantity';
import { productFields, serialize } from '../src/screens/productFormModel';

it('discards fractional reservations before adding them even when their sum is whole', () => {
  const reserved = [0, 1.25, 0.75, 3].map((quantity, index) => ({
    productId: String(index),
    quantity,
  }));
  expect(pickupQuantity(reserved)).toBe(3);
});

it.each(['1.50', '1,50'])(
  'keeps decimal price %s separate from zero stock and threshold',
  (price) => {
    const draft = serialize({ ...productFields(), price, stock: ' 0 ', low: '0' }, 'draft');
    expect(draft).toMatchObject({ priceGrosze: 150, stockQuantity: 0, lowStockAt: 0 });
    expect(productFields(draft)).toMatchObject({ track: true, stock: '0', low: '0' });
  },
);

it('does not restore stale product stock when tracking resumes after being disabled', () => {
  const off = serialize({ ...productFields(), stock: '8', low: '2', track: false }, 'draft');
  const reopened = productFields(off);
  expect(reopened).toMatchObject({ stock: '', low: '', track: false });
  expect(serialize({ ...reopened, track: true }, 'draft')).toMatchObject({
    stockQuantity: 0,
    lowStockAt: null,
  });
});
