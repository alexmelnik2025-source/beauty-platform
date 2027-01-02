import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { splitVolume } from '../src/productVolume';
import { productVisibilityLabel } from '../src/screens/productVisibilityLabel';
import { shippingAmount, shippingAmountErrors } from '../src/shipping';

describe('product weight and volume', () => {
  it.each([
    ['Pasta · 0 g', 'Pasta', '0\u00a0g'],
    ['Serum (0ml)', 'Serum', '0\u00a0ml'],
    ['Powder – 0.125G', 'Powder', '0.125\u00a0G'],
    ['Olejek 0,25 ml', 'Olejek', '0,25\u00a0ml'],
    ['Пудра 2,50г', 'Пудра', '2,50\u00a0г'],
    ['Олія — 1.5 МЛ', 'Олія', '1.5\u00a0МЛ'],
  ])('keeps the original precision and unit in %s', (title, name, volume) => {
    expect(splitVolume(title)).toEqual({ name, volume });
  });

  it.each(['Wax 0.5 oz', 'Serum (2,5 xyz)', 'Набір 50 мл + 1 шт'])(
    'keeps the entire title when the last unit is unknown: %s',
    (title) => {
      expect(splitVolume(title)).toEqual({ name: title, volume: null });
    },
  );
});

it.each(['0,00', '0.0'])('distinguishes free shipping at %s from an unset threshold', (zero) => {
  expect(shippingAmount(zero)).toBe(0);
  expect(shippingAmount('  ')).toBeNull();
  expect(shippingAmountErrors('9,99', zero, 'invalid')).toEqual({
    shippingPriceGrosze: undefined,
    freeShippingFromGrosze: undefined,
  });
});

describe.each(LOCALES)('salon shop in %s', (locale) => {
  const { products, shipping } = DICTIONARIES[locale];

  it('keeps a zero threshold valid and localizes only the invalid delivery price', () => {
    expect(shippingAmountErrors('0,001', '0', shipping.invalidAmount)).toEqual({
      shippingPriceGrosze: shipping.invalidAmount,
      freeShippingFromGrosze: undefined,
    });
  });

  it('does not treat numeric flags as permission to publish', () => {
    const listed = { active: true, inSalonShop: true, inMarketplace: true };
    const label = (flag: keyof typeof listed) =>
      productVisibilityLabel({ ...listed, [flag]: 1 }, products);
    expect(label('active')).toBe(products.hidden);
    expect(label('inSalonShop')).toBe(products.hidden);
    expect(label('inMarketplace')).toBe(products.onSalonPage);
  });
});
