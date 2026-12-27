import { expect, it } from '@jest/globals';
import { LOCALES } from '../src/i18n';
import { saleProductsWords } from '../src/screens/saleProductsWords';
import { saleStockNote } from '../src/stock';

const words = { left: '{n} left', none: 'none', held: 'held' };

it.each<[string, number | null, number, number | null, string]>([
  ['not counted', null, 0, 5, ''],
  ['plenty', 30, 4, 3, ''],
  ['at the level of the salon', 5, 0, 5, '5 left'],
  ['low only without the pieces put aside', 6, 4, 3, '2 left'],
  ['two left without a level', 2, 0, null, '2 left'],
  ['three left without a level', 3, 0, null, ''],
  ['every piece put aside', 3, 3, null, 'held'],
  ['more put aside than there are', 2, 3, 5, 'held'],
  ['nothing at all', 0, 0, null, 'none'],
  ['nothing, with a client waiting', 0, 1, null, 'none'],
])('stock note: %s', (_, stockQuantity, reserved, effectiveLowStockAt, note) => {
  expect(saleStockNote({ stockQuantity, reserved, effectiveLowStockAt }, words)).toBe(note);
});

it('has short words in every language', () => {
  for (const locale of LOCALES) {
    expect(saleProductsWords[locale].add).toMatch(/^\+ \S+$/);
    expect(saleProductsWords[locale].added).toContain('{n}');
  }
});
