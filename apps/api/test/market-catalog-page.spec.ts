import { expect, it } from 'vitest';
import type { Prisma } from '../src/generated/prisma/client';
import { catalogPage } from '../src/shop/market-catalog';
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

it('uses the last returned key, binds it to the filters, and retains totals on an empty page', async () => {
  const market = { country: 'PL', currency: 'PLN' };
  const query = { page: 1, pageSize: 1, sort: 'priceAsc', brand: 'Łuna' } as const;
  const hits = [1, 2].map((n) => ({
    id: '00000000-0000-4000-8000-00000000000' + n,
    name: 'Słońce',
    price: 3500,
    offer: 'offer-' + n,
    sellerCount: 1,
  }));
  const db = {
    $queryRaw: async () => [{ total: 2, hits, facets: {} }],
  } as unknown as Prisma.TransactionClient;
  const first = await catalogPage(db, market, query);
  expect(first.hits).toEqual([hits[0]]);
  expect(first.nextCursor).toBeTruthy();
  const cursor = first.nextCursor!;
  expect(JSON.parse(Buffer.from(cursor, 'base64url').toString())).toMatchObject({
    id: hits[0]!.id,
    price: 3500,
    name: 'Słońce',
    page: 2,
  });
  for (const change of [{ brand: 'Other' }, { sort: 'name' as const }, { cursor: 'broken' }]) {
    await expect(catalogPage(db, market, { ...query, cursor, ...change })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [{ path: 'cursor' }],
    });
  }
  hits.length = 0;
  expect(await catalogPage(db, market, { ...query, cursor })).toMatchObject({
    total: 2,
    hits: [],
    page: 2,
    nextCursor: null,
  });
});

it('returns empty counts and no cursor for a closed market', async () => {
  expect(await catalogPage({} as never, undefined, { page: 1, pageSize: 24 })).toEqual({
    hits: [],
    total: 0,
    page: 1,
    nextCursor: null,
    facets: {
      categories: [],
      brands: [],
      salons: [],
      available: 0,
      minPriceGrosze: null,
      maxPriceGrosze: null,
    },
  });
});
