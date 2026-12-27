import { expect, it } from 'vitest';
import { ShopService } from '../src/shop/shop.service';

it('keeps the last page consistent with its count when an earlier card sells out mid-read', async () => {
  const offer = (id: string) => ({
    id,
    priceGrosze: 2500,
    stockQuantity: 1,
    currency: 'PLN',
    location: { name: 'Barber', shopPaused: false, shopFulfillment: ['pickup_at_salon'] },
  });
  const cards = Array.from({ length: 5000 }, (_, i) => ({
    id: String(i).padStart(4, '0'),
    name: 'Pomade',
    gallery: [],
    offers: [offer(i + '-b'), offer(i + '-a')],
  }));
  // Model Prisma's lazy batch. Another sale commits after COUNT, before SELECT.
  type Read = (rows: typeof cards) => unknown;
  const db = {
    countrySettings: {
      findMany: async () => [
        { countryCode: 'PL', country: { name: 'Poland' }, currency: 'PLN', currencyPrecision: 2 },
      ],
    },
    catalogProduct: {
      count: () => (rows: typeof cards) => rows.length,
      findMany:
        ({ skip, take }: { skip: number; take: number }) =>
        (rows: typeof cards) =>
          rows.slice(skip, skip + take),
    },
    $transaction: async ([count, page]: [Read, Read], options?: { isolationLevel: string }) => {
      const total = count(cards);
      const visible = options?.isolationLevel === 'RepeatableRead' ? cards : cards.slice(1);
      return [total, page(visible)];
    },
  };
  const shop = new ShopService(
    db as never,
    {} as never,
    { heldByProduct: async () => new Map() } as never,
  );
  const result = await shop.list({ page: 100, pageSize: 50 }, { country: 'PL' });
  expect(result.products[0]?.offers.map((o) => o.productId)).toEqual(['4950-a', '4950-b']);
  expect(result.total).toBe(5000);
  expect(result.products.map((p) => p.id)).toEqual(cards.slice(4950).map((c) => c.id));
});
