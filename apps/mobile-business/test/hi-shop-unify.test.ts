import { describe, expect, it } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { productVisibilityLabel } from '../src/screens/productVisibilityLabel';

describe.each(Object.entries(DICTIONARIES))('catalogue visibility in %s', (_, t) => {
  it.each([
    [false, true, true, t.products.hidden],
    [true, false, false, t.products.hidden],
    [true, true, false, t.products.onSalonPage],
    [true, true, true, t.products.inShop],
  ] as const)(
    'active %s, salon %s, marketplace %s',
    (active, inSalonShop, inMarketplace, label) => {
      expect(productVisibilityLabel({ active, inSalonShop, inMarketplace }, t.products)).toBe(
        label,
      );
    },
  );
});
