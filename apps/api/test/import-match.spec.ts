import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { importCatalog } from '../src/shop/catalog-import';
import * as importFields from '../src/shop/import-fields';
import { parseFeed, parsePrice } from '../src/shop/integrations/feed-parser';
import { decodeFeed } from '../src/shop/integrations/feed.service';
import { cut, normalEan, plainText } from '../src/shop/integrations/seller-products';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';
import { createOffer, openSalon } from './market-fixture';

/** Products find their own card, and an odd file never stops an import half-way. */

describe('Reading odd files', () => {
  const stockOf = (stock: string) =>
    parseFeed(`SKU;Nazwa;Cena;Stan\nA;Wosk;5;${stock}`).rows[0]?.stock;

  it.each([
    ['1 200', 1200],
    ['1\u00a0200', 1200],
    ['10 szt.', 10],
    ['2,000', 2],
    ['1,5', 1],
    ['-3', 0],
    ['-0,5', 0],
    ['1.200,00', 1200],
    ['1,200.00', 1200],
    ['1.200.000,00 szt.', 100_000],
    // Text that is no number: nothing to sell, not "sell without counting" (owner, 25.12).
    ['10+', 0],
    ['>10', 0],
    ['brak', 0],
    ['12 34', 0],
    // Nothing said: not counted.
    ['', null],
    [' ', null],
  ])('reads the stock %s', (text, stock) => {
    expect(stockOf(text)).toBe(stock);
  });

  it('does not count the pieces when the file has no stock column', () => {
    expect(parseFeed('SKU;Nazwa;Cena\nA;Wosk;5').rows[0]?.stock).toBeNull();
  });

  it('keeps an absurd stock within what a product can have', () => {
    expect(stockOf('5901234123457')).toBe(100_000);
  });

  it.each([
    ['EUR49.99', 'EUR'],
    ['49.99EUR', 'EUR'],
    ['49,99 €', 'EUR'],
    ['€49.99', 'EUR'],
    ['£10', 'GBP'],
    ['199 Kč', 'CZK'],
    ['250 ₴', 'UAH'],
    ['$12.50', 'USD'],
    ['49.99PLN', 'PLN'],
    ['49,99zł', 'PLN'],
    ['49,99 zł/szt', 'PLN'],
  ])('never takes %s for a price in the salon’s currency', (text, currency) => {
    expect(parsePrice(text)).toMatchObject({ currency });
  });

  it('reads UTF-8 with a BOM, and the UTF-16 table Excel calls "Unicode text"', () => {
    const table = 'Symbol\tNazwa\tCena\nG1\tGrzebień żółty\t5\n';
    for (const bytes of [
      Buffer.from('\ufeff' + table),
      Buffer.from('\ufeff' + table, 'utf16le'),
      Buffer.from('\ufeff' + table, 'utf16le').swap16(),
    ])
      expect(parseFeed(decodeFeed(bytes)).rows).toMatchObject([
        { key: 'G1', name: 'Grzebień żółty', price: 5 },
      ]);
  });

  it('skips Excel’s hint line "sep=;"', () => {
    for (const hint of ['sep=;', '"sep=;"', '\ufeffSEP=;'])
      expect(parseFeed(`${hint}\r\nSKU;Nazwa;Cena\r\nA;Wosk;5`).rows).toMatchObject([
        { key: 'A', name: 'Wosk', price: 5 },
      ]);
    expect(parseFeed('sep=|\nSKU|Nazwa\nA|Wosk').rows).toMatchObject([{ key: 'A' }]);
  });

  it('gives up only the row whose quote never closes, and counts it', () => {
    const read = (...rows: string[]) => {
      const feed = parseFeed(['SKU;Nazwa;Cena', ...rows].join('\n'));
      return [feed.unreadable, ...feed.rows.map((r) => r.name)];
    };
    expect(read('A;"Wosk;5', 'B;Szampon;6', 'C;Olejek;7')).toEqual([1, 'Szampon', 'Olejek']);
    expect(read('A;"Wosk;5', 'B;"Szampon";6', '"C";"Olejek";"7"')).toEqual([
      1,
      'Szampon',
      'Olejek',
    ]);
    expect(read('A;Wosk;5', 'B;"Szampon;6')).toEqual([0, 'Wosk', 'Szampon;6']);
    // Not damage: signs of inches, lines inside a field.
    expect(read('A;"Grzebień 7" czarny;5', 'B;"Dwie', 'linie";6')).toEqual([
      0,
      'Grzebień 7 czarny',
      'Dwie\nlinie',
    ]);
    const shopify = parseFeed('Handle,Title,Variant Price\nwax,"Wax,5\noil,Oil,6\ncomb,Comb,7');
    expect(shopify).toMatchObject({ unreadable: 1, rows: [{ name: 'Oil' }, { name: 'Comb' }] });
  });

  it('reads thousands of broken quotes without holding the server', () => {
    const start = performance.now();
    const feed = parseFeed('SKU;Nazwa;Cena\n' + 'A;"a"";5\n'.repeat(300_000));
    expect(feed.unreadable).toBe(299_999);
    expect(performance.now() - start).toBeLessThan(4000);
  });

  it.each([
    ['ISO-8859-2', [0xb1, 0xb6, 0xbc]],
    ['windows-1250', [0xb9, 0x9c, 0x9f]],
    ['no-such-code', [0xb9, 0x9c, 0x9f]],
    ['utf-8', [0xb9, 0x9c, 0x9f]],
  ])('reads XML that declares %s', (encoding, letters) => {
    const bytes = Buffer.concat([
      Buffer.from(`<?xml version="1.0" encoding="${encoding}"?><rss><item><id>A</id><title>`),
      Buffer.from(letters),
      Buffer.from('</title></item></rss>'),
    ]);
    expect(parseFeed(decodeFeed(bytes)).rows[0]?.name).toBe('ąśź');
  });

  it('takes the code of a barcode as spreadsheets write it, and no placeholder', () => {
    expect(normalEan(' 590 1234-123457 ')).toBe('5901234123457');
    expect(normalEan("'0859104005028")).toBe('0859104005028');
    expect(normalEan('="0859104005028"')).toBe('0859104005028');
    expect(normalEan('0000000000000')).toBeNull();
  });

  it.each(['96385075', '720171984954', '0720171984954', '00720171984954', '1234', 'bad'])(
    'does not use invalid EAN %s for matching or treat it as a missing code',
    (code) => {
      expect(normalEan(code)).toBeUndefined();
      expect(normalEan(null)).toBeNull();
    },
  );

  it('never cuts an emoji in half', () => {
    expect(cut('x'.repeat(119) + '🧴', 120)).toBe('x'.repeat(119));
    expect(plainText('x'.repeat(1999) + '🧴', 2000)).toBe('x'.repeat(1999));
    const key = parseFeed(`SKU;Nazwa\n${'k'.repeat(63)}🧴;Wosk`).rows[0]?.key;
    expect(key).toBe('k'.repeat(63));
  });

  it('finds the key of a row again when it was cut at a space', () => {
    expect(parseFeed(`SKU;Nazwa\n${'k'.repeat(63)} x;Wosk`).rows[0]?.key).toBe('k'.repeat(63));
  });

  it.each([
    ['XML that never closes its tags', () => parseFeed('<rss>' + '<item>'.repeat(60_000))],
    ['a cell of "<"', () => plainText('<'.repeat(60_000), 2000)],
    [
      'an XML text of "<"',
      () => parseFeed(`<rss><item><id>${'<'.repeat(60_000)}</id></item></rss>`),
    ],
  ])('reads %s without holding the server', (_, read) => {
    const start = performance.now();
    read();
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

let ctx: TestContext;
let owner: SignedInUser;
let salon: Awaited<ReturnType<typeof createOrgWithLocation>>;
let base: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

const upload = (body: string | Buffer) =>
  ctx
    .http()
    .post(`${base}/shop/integrations/feed`)
    .set(owner.auth)
    .set('Content-Type', 'text/csv')
    .send(body);
const importRows = (feedId: string, keys: string[]) =>
  ctx
    .http()
    .post(`${base}/shop/integrations/feed/${feedId}/import`)
    .set(owner.auth)
    .send({ items: keys.map((key) => ({ key })) });
const importFile = async (body: string | Buffer) => {
  const { body: preview } = await upload(body).expect(201);
  const keys = preview.products.map((p: { key: string }) => p.key);
  const { body: result } = await importRows(preview.feedId, keys).expect(200);
  return { preview, result };
};

describe('Importing', () => {
  beforeEach(async () => {
    await resetState(ctx);
    owner = await signUp(ctx, 'owner@example.com');
    salon = await createOrgWithLocation(ctx, owner, 'Barber');
    base = `/v1/organizations/${salon.orgId}/locations/${salon.locationId}`;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 404 }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('the catalogue file', () => {
    const item = {
      key: 'K1',
      name: 'Clay 50%',
      brand: 'A_B',
      category: 'styling',
      ean: null,
      priceGrosze: 9000,
      stock: 1,
      offer: false,
      inSalonShop: true,
      inMarketplace: false,
      sourceHandle: 'clay',
      image: null,
    };
    const run = (row: object) =>
      importCatalog(
        ctx.app,
        { items: [{ ...item, ...row }] },
        { location: salon.slug, as: owner.email, dryRun: false },
      );

    it.each([
      ['name', { name: 'Clay 50 ml', brand: 'A_B' }],
      ['brand', { name: 'Clay 50%', brand: 'AxB' }],
    ])('does not rewrite the card of another %s', async (_, other) => {
      const card = await ctx.prisma.catalogProduct.create({
        data: { ...other, createdByLocationId: salon.locationId },
      });
      expect(await run({})).toMatchObject({ created: 1, updated: 0, skipped: [] });
      expect(
        await ctx.prisma.catalogProduct.findUniqueOrThrow({ where: { id: card.id } }),
      ).toMatchObject(other);
    });

    it('still finds the same card in another letter case', async () => {
      await ctx.prisma.catalogProduct.create({
        data: { name: 'CLAY 50%', brand: 'a_b', createdByLocationId: salon.locationId },
      });
      expect(await run({})).toMatchObject({ created: 0, updated: 1, skipped: [] });
    });

    it('does not overwrite the salon’s own product of another name', async () => {
      const market = { country: 'PL', currency: 'PLN', locationId: salon.locationId };
      const own = await ctx.prisma.product.create({
        data: { ...market, name: 'Clay 50 ml', priceGrosze: 4000, stockQuantity: 7 },
      });
      expect(await run({ offer: true })).toMatchObject({ created: 1, updated: 0, skipped: [] });
      expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: own.id } })).toMatchObject({
        name: 'Clay 50 ml',
        priceGrosze: 4000,
        stockQuantity: 7,
      });
    });
  });

  it('joins one product when the file writes its barcode with other leading zeros', async () => {
    const card = await ctx.prisma.catalogProduct.create({
      data: { name: 'Olejek', ean: '0859104005028' },
    });
    const own = await ctx
      .http()
      .post(`${base}/products`)
      .set(owner.auth)
      .send({ name: 'Mój olejek', barcode: '0859104005028', priceGrosze: 100, stockQuantity: 1 })
      .expect(201);
    // Excel drops the first zero.
    const { preview, result } = await importFile(
      'SKU;Nazwa;EAN;Cena;Stan\nOIL;Olejek;859104005028;45,50 zł;4',
    );
    expect(preview.products[0].catalogProductId).toBe(card.id);
    expect(result).toMatchObject({ created: 0, updated: 1, cardsMatched: 1, skipped: [] });
    expect(await ctx.prisma.product.findMany()).toMatchObject([
      { id: own.body.id, barcode: '0859104005028', priceGrosze: 4550, stockQuantity: 4 },
    ]);
  });

  it('gives two products with the placeholder code 0000000000000 their own cards', async () => {
    const { result } = await importFile(
      'SKU;Nazwa;EAN;Cena\nA;Wosk;0000000000000;5\nB;Szampon;0000000000000;6',
    );
    expect(result).toMatchObject({ created: 2, cardsCreated: 2, cardsMatched: 0 });
  });

  it('keeps sizes and brands of one name apart, and renews them on the next import', async () => {
    const file = [
      'SKU;Nazwa;Marka;Cena;Stan',
      'A50;Clay 50 ml;Reuzel;50;1',
      'A100;Clay 100 ml;Reuzel;90;2',
      'B50;Clay 50 ml;Kevin;55;3',
    ].join('\n');
    expect((await importFile(file)).result).toMatchObject({ created: 3, cardsCreated: 3 });
    expect((await importFile(file)).result).toMatchObject({ created: 0, updated: 3 });
    expect(await ctx.prisma.catalogProduct.count()).toBe(3);
    expect(await ctx.prisma.stockMovement.count()).toBe(3);
  });

  it('renews a product that was not counted to 0 when its stock cannot be read', async () => {
    await importFile('SKU;Nazwa;Cena;Stan\nA;Wosk;5;\nB;Szampon;6;');
    const stock = async () =>
      (await ctx.prisma.product.findMany({ orderBy: { priceGrosze: 'asc' } })).map(
        (p) => p.stockQuantity,
      );
    expect(await stock()).toEqual([null, null]);
    await importFile('SKU;Nazwa;Cena;Stan\nA;Wosk;5;brak\nB;Szampon;6;');
    expect(await stock()).toEqual([0, null]);
  });

  it('skips a price of 0 as no price, and keeps the price of a product already there', async () => {
    await importFile('SKU;Nazwa;Cena;Stan\nA;Wosk;5;1');
    const { preview, result } = await importFile(
      'SKU;Nazwa;Cena;Stan\nA;Wosk;0,00 zł;2\nB;Szampon;0;3\nC;Olejek;0.001;3\nD;Pasta;0 EUR;3\nE;Krem;7;3',
    );
    expect(preview.products.map((p: { priceGrosze: number }) => p.priceGrosze)).toEqual([
      null,
      null,
      null,
      null,
      700,
    ]);
    expect(result).toMatchObject({
      created: 1,
      skipped: ['A', 'B', 'C', 'D'].map((key) => ({ key, reason: 'NO_PRICE' })),
    });
    expect(
      await ctx.prisma.product.findMany({
        select: { priceGrosze: true },
        orderBy: { priceGrosze: 'asc' },
      }),
    ).toEqual([{ priceGrosze: 500 }, { priceGrosze: 700 }]);
  });

  it('imports a row with a long name, emoji and a NUL, and the rows after it', async () => {
    const long = 'x'.repeat(119) + '🧴🧴';
    const { result } = await importFile(
      `SKU;Nazwa;Cena;Opis\nA;${long};5;${'o'.repeat(1999)}🧴\nB;Wo\u0000sk;6;\u0000\nC;"Dwie\nlinie";7;`,
    );
    expect(result).toMatchObject({ created: 3, skipped: [] });
    expect(
      await ctx.prisma.product.findMany({
        select: { name: true },
        orderBy: { priceGrosze: 'asc' },
      }),
    ).toMatchObject([{ name: 'x'.repeat(119) }, { name: 'Wosk' }, { name: 'Dwie\nlinie' }]);
  });

  it('accepts the broken half of an emoji written as an XML entity', async () => {
    await upload(
      '<rss><item><id>A</id><title>Wosk &#xD83E;</title><price>5 PLN</price></item></rss>',
    ).expect(201);
  });

  it.each([
    ['nothing', ''],
    ['only a header', 'SKU;Nazwa;Cena\n'],
    ['no known column', 'foo;bar\n1;2'],
    ['a spreadsheet instead of a table', Buffer.from('PK\u0003\u0004\u0000\u0000\u0008', 'latin1')],
  ])('answers clearly to a file with %s', async (_, body) => {
    const res = await upload(body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('FEED_EMPTY');
  });

  it('answers clearly to too many rows', async () => {
    const rows = Array.from({ length: 5001 }, (_, i) => `${i};Wosk ${i};5`);
    const res = await upload(['SKU;Nazwa;Cena', ...rows].join('\n')).expect(413);
    expect(res.body.error.code).toBe('FEED_TOO_LARGE');
  });

  it('finishes even when another import of the same file commits after every product read', async () => {
    const { preview } = await importFile('SKU;Nazwa;Cena;Stan\nS1;Wosk;5;3');
    await ctx.prisma.product.updateMany({ data: { priceGrosze: 400 } });
    const repeat = () => importRows(preview.feedId, ['S1']).expect(200);
    const offerFields = importFields.offerFields;
    let competingImports = 0;
    let importing = false;
    // Force the competing HTTP request to finish between the first request's read and write.
    vi.spyOn(importFields, 'offerFields').mockImplementation(async (tx, product) => {
      if (!importing) {
        importing = true;
        await repeat();
        competingImports += 1;
        importing = false;
      }
      return offerFields(tx, product);
    });

    const { body } = await repeat();
    expect(competingImports).toBeGreaterThan(0);
    expect(body).toMatchObject({ created: 0, updated: 1, skipped: [] });
    expect(await ctx.prisma.product.findMany()).toMatchObject([
      { priceGrosze: 500, stockQuantity: 3 },
    ]);
    expect(await ctx.prisma.catalogProduct.count()).toBe(1);
  });

  it('lets two people import the same file at once', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => {
      const prefix = String(590123412300 + i);
      const sum = [...prefix].reduce((n, d, j) => n + Number(d) * (j % 2 ? 3 : 1), 0);
      return `S${i};Wosk ${i};${prefix}${(10 - (sum % 10)) % 10};5;3`;
    });
    const file = ['SKU;Nazwa;EAN;Cena;Stan', ...rows].join('\n');
    const { body } = await upload(file).expect(201);
    const keys = rows.map((_, i) => `S${i}`);
    for (let round = 0; round < 3; round += 1) {
      const answers = await Promise.all([1, 2, 3].map(() => importRows(body.feedId, keys)));
      expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
      expect(answers.flatMap((a) => a.body.skipped)).toEqual([]);
    }
    expect(await ctx.prisma.product.count()).toBe(12);
    expect(await ctx.prisma.catalogProduct.count()).toBe(12);
  });
});

describe('Filters and searches with "_" and "%"', () => {
  beforeEach(async () => {
    await resetState(ctx);
    owner = await signUp(ctx, 'owner@example.com');
  });

  it('takes them as plain characters', async () => {
    const shop = await openSalon(ctx, owner, 'Barber');
    base = `/v1/organizations/${shop.orgId}/locations/${shop.locationId}`;
    const { id } = await createOffer(ctx, shop, 'Grzebien 50 ml', 1000);
    await ctx.prisma.product.update({ where: { id }, data: { supplier: 'ACxE' } });
    await ctx.prisma.customer.create({
      data: {
        organizationId: shop.orgId,
        name: 'Jan Kowal',
        phone: '+48500600700',
        email: 'janxk@example.com',
      },
    });

    const total = async (query: object) =>
      (await ctx.http().get('/v1/public/shop/products').query(query).expect(200)).body.total;
    expect(await total({ city: 'warszawa' })).toBe(1);
    expect(await total({ q: 'GRZEBIEN' })).toBe(1);
    const csv = async (supplier: string) =>
      (
        await ctx
          .http()
          .get(`${base}/products/export.csv`)
          .query({ supplier })
          .set(owner.auth)
          .expect(200)
      ).text;
    expect(await csv('acXe')).toContain('Grzebien');
    const clients = async (search: string) =>
      (
        await ctx
          .http()
          .get(`/v1/organizations/${shop.orgId}/customers`)
          .query({ search })
          .set(owner.auth)
          .expect(200)
      ).body.length;
    expect(await clients('KOWAL')).toBe(1);

    expect({
      city: await total({ city: 'Warsz_wa' }),
      anyCity: await total({ city: '%' }),
      name: await total({ q: '50%ml' }),
      supplier: (await csv('AC_E')).includes('Grzebien'),
      client: await clients('jan_k'),
    }).toEqual({ city: 0, anyCity: 0, name: 0, supplier: false, client: 0 });
    // A backslash at the end is not half of an escape.
    expect(await total({ city: 'Warszawa\\' })).toBe(0);
    expect((await csv('ACxE\\')).includes('Grzebien')).toBe(false);
  });
});
