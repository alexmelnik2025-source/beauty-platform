import { describe, expect, it } from 'vitest';
import { checkShippingPrices } from '../src/shop/shipping-prices';
import { guestShippingInput, shippingInput } from '../src/shop/shipping.schemas';

const line = { productId: '833eed87-b58c-4c44-9508-dd8020c40b35', quantity: 2 };
const address = {
  name: 'Anna',
  phone: '+48600100200',
  street: 'Polna 2',
  postalCode: '00-001',
  city: 'Warszawa',
  country: 'PL',
  locale: 'pl',
};
const items = [{ name: 'Serum', unitPriceGrosze: 2500 }];

describe('courier price checks', () => {
  it('accepts a legacy request and checks the unit price, not the line total', () => {
    const legacy = shippingInput.parse({ ...address, items: [line] });
    expect(() => checkShippingPrices(legacy, items, 700)).not.toThrow();
    const guest = guestShippingInput.parse({
      ...address,
      email: 'anna@example.org',
      code: '123456',
      items: [{ ...line, expectedPriceGrosze: 2500 }],
      expectedShippingGrosze: 0,
    });
    expect(() => checkShippingPrices(guest, items, 0)).not.toThrow();
  });

  it('identifies the changed offer even if other price changes cancel it out', () => {
    const other = '8467885d-a9dc-4019-afc4-afb25c23c08e';
    const input = shippingInput.parse({
      ...address,
      items: [
        { ...line, expectedPriceGrosze: 2501 },
        { productId: other, quantity: 1, expectedPriceGrosze: 998 },
      ],
    });
    expect(() =>
      checkShippingPrices(input, [...items, { name: 'Oil', unitPriceGrosze: 1000 }], 0),
    ).toThrow(
      expect.objectContaining({
        status: 409,
        code: 'PRICE_CHANGED',
        details: [
          expect.objectContaining({
            productId: line.productId,
            oldPriceGrosze: 2501,
            newPriceGrosze: 2500,
          }),
          expect.objectContaining({ productId: other, oldPriceGrosze: 998, newPriceGrosze: 1000 }),
        ],
      }),
    );
  });

  it.each([
    [0, 700],
    [700, 0],
  ])('rejects a fee changing from %i to %i without a unit price expectation', (before, now) => {
    const input = shippingInput.parse({
      ...address,
      items: [line],
      expectedShippingGrosze: before,
    });
    expect(() => checkShippingPrices(input, items, now)).toThrow(
      expect.objectContaining({
        status: 409,
        code: 'PRICE_CHANGED',
        details: [
          expect.objectContaining({
            path: 'expectedShippingGrosze',
            oldPriceGrosze: before,
            newPriceGrosze: now,
          }),
        ],
      }),
    );
  });

  it.each([-1, 0.5, '100', null])('rejects invalid monetary values (%j)', (amount) => {
    expect(
      shippingInput.safeParse({ ...address, items: [line], expectedShippingGrosze: amount })
        .success,
    ).toBe(false);
    expect(
      shippingInput.safeParse({ ...address, items: [{ ...line, expectedPriceGrosze: amount }] })
        .success,
    ).toBe(false);
  });
});
