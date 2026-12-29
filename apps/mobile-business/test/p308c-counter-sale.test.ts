import { expect, it } from 'vitest';
import { ApiError, type CounterProduct } from '../src/api';
import {
  cartLines,
  cartTotal,
  changeCount,
  keepChoice,
  mayAdd,
  saleBody,
  saleProblem,
  STREET,
} from '../src/counterSale';

const paste: CounterProduct = {
  id: 'paste',
  name: 'Paste',
  priceGrosze: 1999,
  available: 2,
  barcode: null,
  catalogProductId: null,
};

it('keeps the original request for retry when a created sale has an unreadable response', () => {
  expect(saleProblem(new ApiError(201, 'Invalid JSON response'))).toBe('unconfirmed');
});

it('uses refreshed stock even before the screen reconciles its cart', () => {
  const lines = cartLines({ paste: 3 }, [paste]);
  expect(cartTotal(lines)).toEqual({ pieces: 2, amountGrosze: 3998 });
  expect(saleBody(lines, STREET, 'cash', null, false).items).toEqual([
    { productId: 'paste', quantity: 2, unitPriceGrosze: 1999, available: 2 },
  ]);
});

it.each([
  { available: undefined },
  { available: 1.5 },
  { priceGrosze: undefined },
  { priceGrosze: 19.5 },
])('does not sell with invalid stock or price %j', (fields) => {
  const product = { ...paste, ...fields } as CounterProduct;
  expect(mayAdd({}, product)).toBe(false);
  expect(keepChoice({ paste: 2 }, [product])).toEqual({});
  expect(cartLines({ paste: 2 }, [product])).toEqual([]);
});

it('counts two additions up to 99 and keeps the exact amount in grosze', () => {
  const product = { ...paste, available: null };
  const cart = changeCount(changeCount({ paste: 98 }, product, 1), product, 1);
  expect(cartTotal(cartLines(cart, [product]))).toEqual({ pieces: 99, amountGrosze: 197901 });
});
