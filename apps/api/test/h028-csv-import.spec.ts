import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseFeed } from '../src/shop/integrations/feed-parser';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

it('finds the separator across a blank line and a multiline column label', () => {
  const csv = '\r\n"Extra ""data"";\r\nnotes",SKU,Name,Price\r\n,A,Comb,12';
  expect(parseFeed(csv).rows).toMatchObject([{ key: 'A', name: 'Comb', price: 12 }]);
});

it.each([
  'Handle,Title,Variant Price\ncomb,Comb,=D2',
  'ID,Name,Regular price,Sale price\nA,Comb,12,=D2',
])('does not guess a variant or sale price from a formula in %s', (csv) => {
  expect(parseFeed(csv).rows).toMatchObject([{ name: 'Comb', price: null, priceUnclear: true }]);
});

describe('H028: salon CSV imports', () => {
  let ctx: TestContext;
  let owner: SignedInUser;
  let base: string;
  const upload = (csv: string | Buffer, location = base) =>
    ctx
      .http()
      .post(`${location}/shop/integrations/feed`)
      .set(owner.auth)
      .set('Content-Type', 'text/csv')
      .send(csv);
  const importRows = (feedId: string, keys: string[]) =>
    ctx
      .http()
      .post(`${base}/shop/integrations/feed/${feedId}/import`)
      .set(owner.auth)
      .send({ items: keys.map((key) => ({ key })) });

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(async () => {
    await resetState(ctx);
    owner = await signUp(ctx, 'owner@example.com');
    const salon = await createOrgWithLocation(ctx, owner, 'Barber');
    base = `/v1/organizations/${salon.orgId}/locations/${salon.locationId}`;
  });

  it('explains empty files and saves no preview', async () => {
    for (const csv of ['', '\ufeff\r\n', 'SKU;Name;Price\r\n']) {
      expectError((await upload(csv).expect(422)).body, 'FEED_EMPTY');
    }
    expect(await ctx.prisma.shopFeedUpload.count()).toBe(0);
  });

  it('ignores a quoted extra column and counts a shifted row without losing the next price', async () => {
    const csv = [
      'SKU,"Options;size;colour;style",Name,Price',
      'A,"x;y",Oil,12,50',
      'B,"y;z",Comb,"12,50"',
    ].join('\r\n');
    const { body } = await upload(csv).expect(201);
    expect(body).toMatchObject({
      unreadable: 1,
      products: [{ key: 'B', name: 'Comb', priceGrosze: 1250 }],
    });
  });

  it('refuses 10,000 products while the salon can still read its stock and send a smaller file', async () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => `P${i};Oil;12`);
    const [large] = await Promise.all([
      upload(['SKU;Name;Price', ...rows].join('\n')).expect(413),
      ctx.http().get(`${base}/products`).set(owner.auth).expect(200),
    ]);
    expectError(large.body, 'FEED_TOO_LARGE');
    expect(large.body.error.message).toContain('5000');
    expect(await ctx.prisma.shopFeedUpload.count()).toBe(0);
    await upload('SKU;Name;Price\nA;Oil;12').expect(201);
  });

  it('reads Polish text from UTF-8, Excel UTF-16 in either byte order and Windows-1250', async () => {
    const csv = 'SKU;Nazwa;Cena\r\nA;Żółć;12,50';
    for (const bytes of [
      Buffer.from(csv),
      Buffer.from('\ufeff' + csv),
      Buffer.from('\ufeff' + csv, 'utf16le'),
      Buffer.from('\ufeff' + csv, 'utf16le').swap16(),
      Buffer.from('SKU;Nazwa;Cena\r\nA;\xaf\xf3\xb3\xe6;12,50', 'latin1'),
    ]) {
      const { body } = await upload(bytes).expect(201);
      expect(body.products).toMatchObject([{ key: 'A', name: 'Żółć', priceGrosze: 1250 }]);
    }
  });

  it('never prices a product by the row number in a formula, and keeps a leading = in a name as text', async () => {
    const csv = 'SKU;Name;Price\nA;Oil;" =D2"\nB;=Comb;12';
    const { body } = await upload(csv).expect(201);
    expect(body.products).toMatchObject([
      { key: 'A', priceGrosze: null },
      { key: 'B', name: '=Comb', priceGrosze: 1200 },
    ]);
    const result = await importRows(body.feedId, ['A', 'B']).expect(200);
    expect(result.body).toMatchObject({
      created: 1,
      skipped: [{ key: 'A', reason: 'PRICE_UNCLEAR' }],
    });
    expect(
      await ctx.prisma.product.findMany({ select: { name: true, priceGrosze: true } }),
    ).toEqual([{ name: '=Comb', priceGrosze: 1200 }]);
    const stock = await ctx.http().get(`${base}/products/export.csv`).set(owner.auth).expect(200);
    expect(stock.text).toContain("\n'=Comb;");
  });

  it('refuses another salon’s location and preview without changing either salon', async () => {
    const other = await signUp(ctx, 'other@example.com');
    const salon = await createOrgWithLocation(ctx, other, 'Other');
    const otherBase = `/v1/organizations/${salon.orgId}/locations/${salon.locationId}`;
    const csv = 'SKU;Name;Price\nA;Oil;12';
    await upload(csv, otherBase).expect(404);
    const { body } = await ctx
      .http()
      .post(`${otherBase}/shop/integrations/feed`)
      .set(other.auth)
      .set('Content-Type', 'text/csv')
      .send(csv)
      .expect(201);
    const before = await ctx.prisma.shopFeedUpload.findMany();
    expect(before).toMatchObject([{ id: body.feedId, locationId: salon.locationId }]);
    await importRows(body.feedId, ['A']).expect(404);
    expect(await ctx.prisma.shopFeedUpload.findMany()).toEqual(before);
    expect(await ctx.prisma.product.count()).toBe(0);
  });
});
