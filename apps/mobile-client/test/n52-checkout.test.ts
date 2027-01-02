import { expect, it } from 'vitest';
import { checkoutCopy, checkoutSellers } from '@beauty/api-client/checkout';
import { DICTIONARIES } from '../src/i18n';
import { basketParts } from '../src/locales/basketParts';
import type { Locale } from '../src/api';

it('keeps the payment obligation and checkout disclosures in every client language', () => {
  expect(Object.keys(checkoutCopy).sort()).toEqual(Object.keys(DICTIONARIES).sort());
  expect(checkoutCopy.pl.order).toBe('Zamawiam i płacę przy odbiorze');
  for (const locale of Object.keys(DICTIONARIES) as Locale[]) {
    const words = checkoutCopy[locale];
    expect(basketParts[locale].order).toBe(words.order);
    expect(words.returns).toContain('14');
    expect(words.rules).toContain('14');
    expect(words.conditions).toContain('VIBNI');
    expect(Object.values(words).every((s) => s.trim())).toBe(true);
  }
});

it('links products to their own legal seller even at one pickup point', () => {
  const seller = {
    legalName: 'Example',
    registrationCountry: 'PL',
    registrationNumber: '101',
    legalAddress: 'Testowa 1',
  };
  const other = { ...seller, registrationNumber: '102' };
  const rows = [
    { name: 'A', checkoutSeller: seller },
    { name: 'B', checkoutSeller: other },
    { name: 'C', checkoutSeller: { ...seller } },
    { name: 'D' },
  ];
  expect(checkoutSellers(rows)).toMatchObject([
    { seller, products: 'A, C' },
    { seller: other, products: 'B' },
    { products: 'D', seller: undefined },
  ]);
  expect(checkoutSellers([rows[0]!, rows[2]!])).toMatchObject([{ seller, products: undefined }]);
});
