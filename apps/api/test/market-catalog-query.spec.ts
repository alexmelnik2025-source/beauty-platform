import { expect, it } from 'vitest';
import { publicShopQuerySchema } from '../src/shop/shop.schemas';

it('keeps literal search text and rejects filters PostgreSQL cannot represent', () => {
  for (const q of ['A', '🧴', '%', '\\', 'x'.repeat(120)]) {
    expect(publicShopQuerySchema.parse({ q }).q).toBe(q);
  }
  expect(publicShopQuerySchema.safeParse({ q: 'x'.repeat(200) }).success).toBe(false);
  for (const field of ['q', 'city']) {
    expect(publicShopQuerySchema.safeParse({ [field]: 'A\0B' }).success).toBe(false);
  }
});

it('does not send an unsafe offset to the catalogue query', () => {
  expect(publicShopQuerySchema.parse({ page: '100', pageSize: '50' })).toEqual({
    page: 100,
    pageSize: 50,
  });
  expect(
    publicShopQuerySchema.safeParse({ page: String(Number.MAX_SAFE_INTEGER), pageSize: '50' })
      .success,
  ).toBe(false);
});

it('accepts inclusive prices in minor units and does not coerce false to true', () => {
  expect(
    publicShopQuerySchema.parse({
      available: 'false',
      minPriceGrosze: '0',
      maxPriceGrosze: '0',
      sort: 'priceDesc',
      brand: '  Świt ',
      salon: 'test-salon',
      cursor: 'start',
    }),
  ).toMatchObject({
    available: false,
    minPriceGrosze: 0,
    maxPriceGrosze: 0,
    sort: 'priceDesc',
    brand: 'Świt',
    salon: 'test-salon',
  });
});

it.each([
  { minPriceGrosze: '-1' },
  { maxPriceGrosze: '9.99' },
  { maxPriceGrosze: '2147483648' },
  { minPriceGrosze: '1000', maxPriceGrosze: '999' },
  { sort: 'popular' },
  { available: '0' },
  { brand: 'a\0b' },
  { salon: ['a', 'b'] },
  { cursor: 'start', page: '2' },
])('rejects invalid catalogue query %j', (query) => {
  expect(publicShopQuerySchema.safeParse(query).success).toBe(false);
});
