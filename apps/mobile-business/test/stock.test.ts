import { describe, expect, it } from 'vitest';
import {
  forOrder,
  needsReorder,
  orderQuantity,
  orderText,
  parseDelivery,
  parseStock,
  stocktakeCount,
  toOrderNames,
} from '../src/stock';
import { forOrder as webForOrder, orderQuantity as webOrderQuantity } from '../../web/lib/to-order';

describe('parseStock (task 431)', () => {
  it('empty means the pieces are not counted', () => {
    expect(parseStock('')).toBeNull();
    expect(parseStock('  ')).toBeNull();
  });

  it('reads whole pieces', () => {
    expect(parseStock('0')).toBe(0);
    expect(parseStock(' 12 ')).toBe(12);
    expect(parseStock('100000')).toBe(100_000);
  });

  it('refuses anything else', () => {
    expect(parseStock('-1')).toBeUndefined();
    expect(parseStock('1,5')).toBeUndefined();
    expect(parseStock('abc')).toBeUndefined();
    expect(parseStock('100001')).toBeUndefined();
  });
});

describe('stocktakeCount', () => {
  it('keeps untouched tracked and untracked quantities', () => {
    expect(stocktakeCount(undefined, null)).toBeNull();
    expect(stocktakeCount(undefined, 0)).toBe(0);
    expect(stocktakeCount(undefined, 37)).toBe(37);
  });

  it.each(['', '  ', '-1', 'abc', '1.5', '1e2', '100001', '0000000'])(
    'rejects an explicitly entered invalid count %j',
    (text) => {
      expect(stocktakeCount(text, 7)).toBeUndefined();
      expect(stocktakeCount(text, null)).toBeUndefined();
    },
  );

  it('accepts zero for an untracked product and the upper bound', () => {
    expect(stocktakeCount('000000', null)).toBe(0);
    expect(stocktakeCount(' 100000 ', 0)).toBe(100_000);
  });
});

describe('toOrderNames (task 465)', () => {
  const state = (x: { left: number }) => (x.left === 0 ? 'Brak' : `zostało ${x.left}`);

  it('without suppliers keeps the plain list', () => {
    expect(
      toOrderNames(
        [
          { name: 'Pomada', supplier: null, left: 0 },
          { name: 'Szampon', supplier: null, left: 3 },
        ],
        state,
        'bez dostawcy',
      ),
    ).toBe('Pomada (Brak), Szampon (zostało 3)');
  });

  it('groups by supplier in any letter case, alphabetically, the rest last', () => {
    expect(
      toOrderNames(
        [
          { name: 'Szampon', supplier: null, left: 3 },
          { name: 'Pomada', supplier: 'Hairgum', left: 0 },
          { name: 'Wosk', supplier: 'Barber Hurt', left: 5 },
          { name: 'Glinka', supplier: 'hairgum', left: 1 },
        ],
        state,
        'bez dostawcy',
      ),
    ).toBe(
      'Barber Hurt — Wosk (zostało 5); Hairgum — Pomada (Brak), Glinka (zostało 1); bez dostawcy — Szampon (zostało 3)',
    );
  });
});

describe('orderQuantity (task 473)', () => {
  it('orders enough for 30 days at the last pace', () => {
    expect(orderQuantity({ stockQuantity: 0, effectiveLowStockAt: null }, 2)).toBe(2);
    expect(orderQuantity({ stockQuantity: 1, effectiveLowStockAt: 1 }, 10)).toBe(9);
  });

  it('gets above "Kończy się przy" when little is sold, never less than one', () => {
    expect(orderQuantity({ stockQuantity: 3, effectiveLowStockAt: 3 }, 0)).toBe(1);
    expect(orderQuantity({ stockQuantity: 0, effectiveLowStockAt: 5 }, 0)).toBe(6);
    expect(orderQuantity({ stockQuantity: 0, effectiveLowStockAt: null }, 0)).toBe(1);
    expect(orderQuantity({ stockQuantity: 8, effectiveLowStockAt: 2 }, 3)).toBe(1);
  });

  it('uses the level of the salon, and the own level of the product before it', () => {
    // As the API returns them with the salon's level at 5.
    const bySalon = { stockQuantity: 0, lowStockAt: null, effectiveLowStockAt: 5 };
    const ownZero = { stockQuantity: 0, lowStockAt: 0, effectiveLowStockAt: 0 };
    for (const quantity of [orderQuantity, webOrderQuantity]) {
      expect(quantity(bySalon, 0)).toBe(6);
      expect(quantity(ownZero, 0)).toBe(1);
      expect(quantity(bySalon, 10)).toBe(10);
    }
  });
});

describe('orderText (task 473)', () => {
  const labels = { title: 'Zamówienie', noSupplier: 'bez dostawcy', pieces: '{n} szt.' };
  const product = (
    id: string,
    name: string,
    supplier: string | null,
    stock: number,
    low: number | null,
  ) => ({
    id,
    name,
    supplier,
    stockQuantity: stock,
    effectiveLowStockAt: low,
  });

  it('without suppliers is one list', () => {
    expect(
      orderText(
        [product('a', 'Pomada', null, 0, null), product('b', 'Szampon', null, 3, 3)],
        new Map([['a', 2]]),
        labels,
      ),
    ).toBe('Zamówienie:\n- Pomada — 2 szt.\n- Szampon — 1 szt.');
  });

  it('is one block per supplier, alphabetically, the rest last', () => {
    expect(
      orderText(
        [
          product('s', 'Szampon', null, 3, 3),
          product('p', 'Pomada', 'Hairgum', 0, null),
          product('w', 'Wosk', 'Barber Hurt', 5, 5),
          product('g', 'Glinka', 'hairgum', 1, 1),
        ],
        new Map([['p', 2]]),
        labels,
      ),
    ).toBe(
      'Zamówienie — Barber Hurt:\n- Wosk — 1 szt.\n\n' +
        'Zamówienie — Hairgum:\n- Pomada — 2 szt.\n- Glinka — 1 szt.\n\n' +
        'Zamówienie — bez dostawcy:\n- Szampon — 1 szt.',
    );
  });
});

describe('parseDelivery (task 477)', () => {
  it('empty means nothing came; at least one piece', () => {
    expect(parseDelivery('')).toBeNull();
    expect(parseDelivery(' 4 ')).toBe(4);
    expect(parseDelivery('0')).toBeUndefined();
    expect(parseDelivery('-1')).toBeUndefined();
    expect(parseDelivery('dwa')).toBeUndefined();
  });
});

it.each([0, 3, 5, 7])(
  'uses free pieces after %i holds in both supplier orders without changing the count',
  (held) => {
    const product = {
      id: 'oil',
      stockQuantity: 5,
      active: true,
      lowStock: held >= 3,
      effectiveLowStockAt: 2,
    };
    const reserved = new Map([
      ['oil', held],
      ['other', 4],
    ]);
    const mobile = forOrder(product, reserved);
    const web = webForOrder(product, reserved);
    expect(mobile).toEqual(web);
    expect(mobile.stockQuantity).toBe(Math.max(0, 5 - held));
    expect(needsReorder(mobile)).toBe(held >= 3);
    expect(orderQuantity(mobile, 6)).toBe(Math.min(6, held + 1));
    expect(webOrderQuantity(web, 6)).toBe(Math.min(6, held + 1));
    expect(product.stockQuantity).toBe(5);
    expect(forOrder({ ...product, stockQuantity: null }, reserved).stockQuantity).toBeNull();
  },
);
