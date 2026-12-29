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
