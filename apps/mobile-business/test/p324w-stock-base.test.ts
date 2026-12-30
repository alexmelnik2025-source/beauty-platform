import { expect, it } from 'vitest';
import type { BaseIntegration, BaseSyncRun, ProductList } from '../src/api';
import { checkedBaseStatus, lastSyncLine, runFailed, runResultText } from '../src/baseStatus';
import { DICTIONARIES } from '../src/i18n';
import {
  hasSaleStock,
  needsReorder,
  orderQuantity,
  saleStockNote,
  visitSaleProducts,
  visitStockLabel,
} from '../src/stock';

const counts = { checked: 3, changed: 1, missing: 0, errorCode: null };

it.each([
  { finishedAt: null },
  { errorCode: undefined },
  { errorCode: '' },
  { errorCode: 'NEW_FAILURE' },
])('does not announce success for %j', (fields) => {
  const run = { ...counts, ...fields } as BaseSyncRun;
  expect(runFailed(run)).toBe(true);
  for (const t of Object.values(DICTIONARIES))
    expect(runResultText(run, t)).toBe(t.shop.base.errors.other);
});

it('keeps compact completed replies and partial market updates', () => {
  expect(runFailed(counts as BaseSyncRun)).toBe(false);
  expect(runFailed({ ...counts, errorCode: 'OTHER_MARKET' } as BaseSyncRun)).toBe(false);
});

it('uses the translated fallback for an unknown Base error and rejects an unknown connection state', () => {
  expect(() => checkedBaseStatus({ connected: 'unknown' } as unknown as BaseIntegration)).toThrow();
  for (const t of Object.values(DICTIONARIES))
    expect(lastSyncLine({ lastErrorCode: 'NEW_FAILURE' } as BaseIntegration, t)).toBe(
      t.shop.base.errors.other,
    );
});

const words = { left: '{n} left', none: 'none', held: 'held' };
it.each([-1, 0.75, NaN, Infinity])('does not offer a whole piece from %s', (stockQuantity) => {
  const row = { stockQuantity, reserved: 0, lowStock: true, effectiveLowStockAt: null };
  expect(hasSaleStock(stockQuantity)).toBe(false);
  expect(saleStockNote(row, words)).toBe(words.none);
  for (const t of Object.values(DICTIONARIES))
    expect(visitStockLabel(row, t.products)).toBe(t.products.stockNone);
});

it('reorders when less than one piece remains and suggests whole pieces', () => {
  expect(needsReorder({ active: true, stockQuantity: 0.75, lowStock: false })).toBe(true);
  expect(orderQuantity({ stockQuantity: 1.75, effectiveLowStockAt: null }, 4)).toBe(3);
});

it('counts only whole free pieces after reservations', () => {
  const row = { stockQuantity: 2.5, reserved: 1, lowStock: false, effectiveLowStockAt: null };
  expect(hasSaleStock(row.stockQuantity, row.reserved)).toBe(true);
  expect(saleStockNote(row, words)).toBe('1 left');
  expect(visitStockLabel(row, DICTIONARIES.pl.products)).toBe(
    visitStockLabel({ ...row, stockQuantity: 2 }, DICTIONARIES.pl.products),
  );
  expect(saleStockNote({ ...row, stockQuantity: 1.5 }, words)).toBe(words.held);
});

it('keeps untracked stock distinct from a missing quantity and skips unusable product IDs', () => {
  const list = {
    products: [
      { active: true },
      { id: 'a', active: true },
      { id: 'b', active: true, stockQuantity: null },
    ],
  } as ProductList;
  expect(
    visitSaleProducts(list).map((p) => [p.id, hasSaleStock(p.stockQuantity, p.reserved)]),
  ).toEqual([
    ['a', false],
    ['b', true],
  ]);
});
