import { expect, it } from 'vitest';
import { LOCALES } from '../src/i18n';
import {
  categories,
  conflictingCodes,
  margin,
  productFields,
  purchaseNet,
  serialize,
  validScan,
  variantFields,
} from '../src/screens/productFormModel';
import { formWords } from '../src/screens/productFormWords';

it('keeps blank draft prices distinct from explicit zeroes', () => {
  const blank = serialize({ ...productFields(), price: ' ', compare: '\t' }, 'draft');
  expect(blank).toMatchObject({
    priceGrosze: null,
    compareAtPriceGrosze: null,
    purchasePriceGrosze: null,
  });
  expect(productFields(blank)).toMatchObject({ price: '', compare: '', cost: '' });
  const free = serialize(
    { ...productFields(), price: '0', compare: '0,00', cost: '0.00' },
    'draft',
  );
  expect(productFields(free)).toMatchObject({ price: '0', compare: '0', cost: '0' });
  expect(margin('0', '0')).toBeNull();
  expect(margin('0,01', '0')).toEqual({ value: 1, percent: 100 });
});

it.each(['-1', '1.234', '1,2.3', '1e2', '1 2', '100000,01'])(
  'rejects %s in margin calculations',
  (bad) => {
    expect(purchaseNet(bad, true, 23)).toBeUndefined();
    expect(margin('10', bad)).toBeNull();
    expect(margin(bad, '1')).toBeNull();
    expect(
      serialize({ ...productFields(), price: bad, compare: bad, cost: bad }, 'draft'),
    ).toMatchObject({
      priceGrosze: null,
      compareAtPriceGrosze: null,
      purchasePriceGrosze: null,
    });
  },
);

it('opens an incomplete draft without variants or stock as untracked', () => {
  const draft = serialize({ ...productFields(), track: false }, 'draft');
  Reflect.deleteProperty(draft, 'variants');
  expect(productFields(draft)).toMatchObject({ variants: [], track: false, stock: '' });
});

it('counts zero as tracked stock and clears counts and thresholds when tracking stops', () => {
  const form = { ...productFields(), stock: '100000', low: '0' };
  expect(serialize(form, 'active')).toMatchObject({ stockQuantity: 100000, lowStockAt: 0 });
  const variants = [
    { label: 'S', priceGrosze: 0, stockQuantity: 0, ean: '96385074' },
    { label: 'L', priceGrosze: 125, stockQuantity: null, ean: '0720171984953' },
  ];
  const draft = serialize({ ...form, variants }, 'draft');
  expect(draft.stockQuantity).toBeNull();
  expect(draft.variants.map((v) => v.stockQuantity)).toEqual([0, 0]);
  const reopened = productFields({ ...draft, variants });
  expect(reopened.track).toBe(true);
  expect(variantFields(variants[0])).toMatchObject({ stock: '0', price: '0' });
  expect(variantFields(variants[1])).toMatchObject({ stock: '', price: '1,25' });
  const off = serialize({ ...reopened, track: false }, 'active');
  expect(off.lowStockAt).toBeNull();
  expect(off.variants.map((v) => v.stockQuantity)).toEqual([null, null]);
  for (const path of ['variants.1.ean', 'variants[1].ean'])
    expect(conflictingCodes(off, 'EAN_TAKEN', [{ path }])).toEqual(['0720171984953']);
});

it('keeps leading zeroes in EANs and separates internal barcodes from scanned codes', () => {
  const save = (barcode: string) => serialize({ ...productFields(), barcode }, 'draft');
  expect(save(' 0720 171984953 ')).toMatchObject({
    barcode: '0720171984953',
    ean: '0720171984953',
  });
  expect(save('0720171984954')).toMatchObject({ barcode: null, ean: null });
  expect(save(' ab-12 ')).toMatchObject({ barcode: 'AB-12', ean: null });
  for (const code of ['96385074', '720171984953', '0720171984953', '00720171984953']) {
    expect(validScan(code)).toBe(true);
    expect(validScan(code.slice(0, -1) + '0')).toBe(false);
    expect(validScan('0'.repeat(code.length))).toBe(false);
  }
});

it.each(LOCALES)('provides all form labels, categories and VAT placeholders in %s', (locale) => {
  const words = formWords[locale];
  expect(Object.keys(words).sort()).toEqual(Object.keys(formWords.pl).sort());
  for (const label of Object.values(words).flat()) expect(label.trim()).not.toBe('');
  expect(words.categories).toHaveLength(categories.length);
  expect(new Set(words.categories).size).toBe(categories.length);
  expect(words.costWithVat.match(/\{\w+\}/g)).toEqual(['{percent}']);
  expect(words.costSaved.match(/\{\w+\}/g)).toEqual(['{amount}']);
  expect(words.invalidEan).toContain('EAN');
});
