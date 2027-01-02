import dns from 'node:dns';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { LocationAccessService } from '../src/organizations/location-access.service';
import { parseFeed, parsePrice } from '../src/shop/integrations/feed-parser';
import { decodeFeed, ShopFeedService } from '../src/shop/integrations/feed.service';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Task Q4 (part 3): "Importuj z pliku" — a seller without Base sends its product file (Google
 * Merchant XML, Ceneo XML or CSV), ticks products and imports them like from Base.
 */

const GOOGLE = `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0"><channel>
<title>Sklep</title>
<item>
  <g:id>RZ-1</g:id>
  <g:title><![CDATA[Reuzel Pink Pomade & więcej]]></g:title>
  <g:description>Mocne &lt;b&gt;utrwalenie&lt;/b&gt;</g:description>
  <g:price>69.99 PLN</g:price>
  <g:sale_price>59.00 PLN</g:sale_price>
  <g:gtin>0859104005028</g:gtin>
  <g:brand>Reuzel</g:brand>
  <g:availability>out_of_stock</g:availability>
  <g:image_link>https://example.com/p.jpg</g:image_link>
</item>
<item><g:id>NO-NAME</g:id><g:price>1 PLN</g:price></item>
</channel></rss>`;

const CENEO = `<?xml version="1.0" encoding="utf-8"?>
<offers xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="1">
<group name="other">
<o id="501" url="https://example.com/501" price="45.50" avail="1" stock="3">
  <cat><![CDATA[Broda]]></cat>
  <name><![CDATA[Olejek do brody]]></name>
  <imgs><main url="https://example.com/501.jpg"/></imgs>
  <desc><![CDATA[<p>Cedr</p>]]></desc>
  <attrs><a name="Producent"><![CDATA[Barber Co]]></a><a name="EAN"><![CDATA[5901234123457]]></a></attrs>
</o>
</group>
</offers>`;

const CSV = [
  'Symbol;Nazwa;EAN;Cena brutto;Stan;Marka;Opis',
  'GR-1;"Grzebień ""Pro""; czarny";;"12,00";10;;"Dwie',
  'linie"',
  'OIL-1;Olejek do brody;5901234123457;45,50 zł;2;Barber Co;',
  'EUR-1;Wosk;;9.99 EUR;1;;',
  'NOPRICE;Szczotka;;;;;',
  ';Bez symbolu;;5;;;',
].join('\r\n');

describe('Reading product files', () => {
  it('rejects shifted CSV columns without losing the next product', () => {
    const feed = parseFeed('SKU,Name,Price,Stock\nA,Oil,49,99,3\nB,Oil 3","12,50",4');
    expect(feed.unreadable).toBe(1);
    expect(feed.rows).toMatchObject([{ key: 'B', name: 'Oil 3"', price: 12.5, stock: 4 }]);
  });

  it('ignores XML markup in comments and CDATA when reading offers', () => {
    const xml = `<rss><!-- <item><id>old</id><title>Old</title></item> -->
      <item><id>A</id><title>Oil</title>
      <description><![CDATA[<g:sale_price>1</g:sale_price> &amp;]]></description>
      <g:price>49 PLN</g:price></item></rss>`;
    expect(parseFeed(xml).rows).toMatchObject([
      { key: 'A', price: 49, description: '<g:sale_price>1</g:sale_price> &amp;' },
    ]);
  });

  it('reads Google Merchant XML: sale price first, out of stock as 0, entities and CDATA', () => {
    const feed = parseFeed(GOOGLE);
    expect(feed.format).toBe('google');
    expect(feed.unreadable).toBe(1);
    expect(feed.rows).toEqual([
      {
        key: 'RZ-1',
        name: 'Reuzel Pink Pomade & więcej',
        ean: '0859104005028',
        sku: null,
        brand: 'Reuzel',
        price: 59,
        currency: 'PLN',
        stock: 0,
        description: 'Mocne <b>utrwalenie</b>',
        imageUrl: 'https://example.com/p.jpg',
      },
    ]);
  });

  it('reads Ceneo XML with its attributes', () => {
    const feed = parseFeed(CENEO);
    expect(feed.format).toBe('ceneo');
    expect(feed.rows).toEqual([
      {
        key: '501',
        name: 'Olejek do brody',
        ean: '5901234123457',
        sku: null,
        brand: 'Barber Co',
        price: 45.5,
        currency: null,
        stock: 3,
        description: '<p>Cedr</p>',
        imageUrl: 'https://example.com/501.jpg',
      },
    ]);
  });

  it('reads a Polish CSV: columns by name, quotes, commas in prices, Windows-1250', () => {
    const feed = parseFeed(CSV);
    expect(feed.format).toBe('csv');
    expect(feed.unreadable).toBe(1);
    expect(feed.rows.map((r) => [r.key, r.name, r.price, r.currency, r.stock])).toEqual([
      ['GR-1', 'Grzebień "Pro"; czarny', 12, null, 10],
      ['OIL-1', 'Olejek do brody', 45.5, 'PLN', 2],
      ['EUR-1', 'Wosk', 9.99, 'EUR', 1],
      ['NOPRICE', 'Szczotka', null, null, null],
    ]);
    expect(feed.rows[0]?.description).toBe('Dwie\nlinie');
    expect(feed.rows[1]).toMatchObject({ ean: '5901234123457', brand: 'Barber Co', sku: 'OIL-1' });

    // Polish Excel saves CSV in Windows-1250: "ń" is the byte 0xF1 there.
    const cp1250 = Buffer.from('Nazwa,Cena,SKU\nGrzebie\xf1,5,G1\n', 'latin1');
    expect(parseFeed(decodeFeed(cp1250)).rows[0]?.name).toBe('Grzebień');
    expect(parsePrice('1.299,00 zł')).toEqual({ price: 1299, currency: 'PLN' });
    expect(parsePrice('1,299.50')).toEqual({ price: 1299.5, currency: null });
    expect(parsePrice('abc')).toEqual({ price: null, currency: null });
  });

  it.each([
    ['49.99', 49.99],
    ['49,9', 49.9],
    ['49.9900', 49.99],
    ['49,9900', 49.99],
    ['0.999', 0.999],
    ['1299.000', 1299],
    ['1299', 1299],
    ['1 299', 1299],
    ['1 299,00', 1299],
    ['1\u00a0299,00 zł', 1299],
    ['1\u202f299.00', 1299],
    ['1,299.00', 1299],
    ['1.299,00', 1299],
    ['1,299.0000', 1299],
    ['1.299.000', 1299000],
    ['1,299,000.50', 1299000.5],
    ['12 zł', 12],
    ['49,- zł', 49],
  ])('reads the price %s', (text, price) => {
    expect(parsePrice(text)).toMatchObject({ price });
    expect(parsePrice(text).unclear).toBeUndefined();
  });

  // One and the same text means 20 zł to one shop and almost 20 000 zł to another.
  it.each([
    '19.999',
    '19,999 zł',
    '1.299',
    '49.990',
    '1,29,00',
    '12 34',
    '1.29.99',
    '10-20',
    '12 zł / 100 ml',
  ])('never guesses the price %s', (text) => {
    expect(parsePrice(text)).toMatchObject({ price: null, unclear: true });
  });

  it('does not fall back to the regular price when the sale price is unclear', () => {
    const feed = parseFeed(GOOGLE.replace('59.00 PLN', '1.299 PLN'));
    expect(feed.rows[0]).toMatchObject({ price: null, priceUnclear: true });
  });
});

const table = (...rows: string[][]) =>
  rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n');
const brief = (text: string) => {
  const feed = parseFeed(text);
  return {
    unreadable: feed.unreadable,
    rows: feed.rows.map((r) => [r.key, r.name, r.price, r.stock, r.ean, r.imageUrl]),
  };
};
const front = 'https://cdn.example.com/front.jpg';
const small = 'https://cdn.example.com/small.jpg';

describe('Reading a shop’s own export', () => {
  it('reads Shopify’s classic columns: variants, a product without options, pictures', () => {
    const text = table(
      // prettier-ignore
      ['Handle', 'Title', 'Body (HTML)', 'Vendor', 'Option1 Name', 'Option1 Value', 'Option2 Name', 'Option2 Value', 'Option3 Name', 'Option3 Value', 'Variant SKU', 'Variant Inventory Tracker', 'Variant Inventory Qty', 'Variant Price', 'Variant Compare At Price', 'Variant Barcode', 'Image Src', 'Image Position', 'Variant Image'],
      // prettier-ignore
      ['clay', 'Clay', '<p>Matte</p>', 'Reuzel', 'Size', '100 ml', 'Scent', 'Mint', '', '', 'CL-100', 'shopify', '13', '120.00', '150.00', "'5901234123457", front, '1', ''],
      // prettier-ignore
      ['clay', '', '', '', '', '50 ml', '', 'Mint', '', '', 'CL-50', 'shopify', '8', '70.00', '', '', '', '', small],
      // prettier-ignore
      ['clay', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'https://cdn.example.com/back.jpg', '2', ''],
      // prettier-ignore
      ['comb', 'Comb', '', 'Kent', 'Title', 'Default Title', '', '', '', '', '', '', '0', '24.90', '', '', '', '', ''],
    );
    expect(brief(text)).toEqual({
      unreadable: 0,
      rows: [
        ['CL-100', 'Clay · 100 ml · Mint', 120, 13, '5901234123457', front],
        ['CL-50', 'Clay · 50 ml · Mint', 70, 8, null, small],
        // Shopify does not count this one: the 0 is not "sold out".
        ['comb', 'Comb', 24.9, null, null, null],
      ],
    });
    expect(parseFeed(text).rows[1]).toMatchObject({ brand: 'Reuzel', description: '<p>Matte</p>' });
  });

  it.each(['Barcode', 'Barcodes'])('reads Shopify’s newer columns (%s)', (barcode) => {
    const text = table(
      // prettier-ignore
      ['Title', 'URL handle', 'Description', 'Vendor', 'SKU', barcode, 'Option1 name', 'Option1 value', 'Price', 'Compare-at price', 'Inventory tracker', 'Inventory quantity', 'Product image URL', 'Variant image URL'],
      // prettier-ignore
      ['Clay', 'clay', 'Matte', 'Reuzel', 'CL-100', '5901234123457', 'Size', '100 ml', '120.00', '', 'shopify', '13', front, ''],
      ['', 'clay', '', '', 'CL-50', '', '', '50 ml', '70.00', '', 'shopify', '8', '', small],
      ['', 'clay', '', '', '', '', '', '', '', '', '', '', small, ''],
    );
    expect(brief(text)).toEqual({
      unreadable: 0,
      rows: [
        ['CL-100', 'Clay · 100 ml', 120, 13, '5901234123457', front],
        ['CL-50', 'Clay · 50 ml', 70, 8, null, small],
      ],
    });
  });

  it('keeps Shopify variants apart when their SKU is missing or shared', () => {
    const long = 'a-very-long-handle-'.repeat(5);
    const { unreadable, rows } = brief(
      table(
        ['Handle', 'Title', 'Option1 Value', 'Variant SKU', 'Variant Price'],
        ['wax', 'Wax', 'S', 'W', '10.00'],
        ['wax', '', 'M', 'W', '11.00'],
        [long, 'Long', 'S', '', '12.00'],
        [long, '', 'M', '', '13.00'],
        ['ghost', '', 'S', 'G', '1.00'],
      ),
    );
    expect(rows.map((r) => r[1])).toEqual(['Wax · S', 'Wax · M', 'Long · S', 'Long · M']);
    expect(new Set(rows.map((r) => r[0])).size).toBe(4);
    // The first row of "ghost" was cut out of the file: nobody knows its name.
    expect(unreadable).toBe(1);
  });

  // prettier-ignore
  const WOO = ['ID', 'Type', 'SKU', 'GTIN, UPC, EAN, or ISBN', 'Name', 'Published', 'Description', 'Date sale price starts', 'Date sale price ends', 'In stock?', 'Stock', 'Sale price', 'Regular price', 'Images', 'Parent', 'Attribute 1 name', 'Attribute 1 value(s)'];

  it('reads a WooCommerce export: simple products, variations and their parent', () => {
    expect(
      brief(
        table(
          WOO,
          // prettier-ignore
          ['1', 'simple', 'OIL', '5901234123457', 'Oil', '1', '', '', '', '1', '6', '', '65,00', `${front}, ${small}`, '', '', ''],
          // prettier-ignore
          ['2', 'variable', 'CLAY', '', 'Clay', '1', 'Matte', '', '', '1', '9', '', '', front, '', 'Size', '100 ml, 50 ml'],
          // prettier-ignore
          ['3', 'variation', 'CLAY-100', '', 'Clay - 100 ml', '1', '', '', '', '1', '4', '99', '120', small, 'CLAY', 'Size', '100 ml'],
          // prettier-ignore
          ['4', 'variation, virtual', '', '', 'Clay', '1', '', '', '', '1', 'parent', '', '70.5000', '', 'CLAY', 'Size', '1\\,5 l'],
          // prettier-ignore
          ['5', 'variable', '', '', 'Comb', '1', '', '', '', '1', '', '', '', '', '', 'Color', 'Black'],
          // prettier-ignore
          ['6', 'variation', '', '', '', '1', '', '', '', '0', '', '', '24.90', '', 'id:5', 'Color', 'Black'],
        ),
      ),
    ).toEqual({
      unreadable: 0,
      rows: [
        ['1', 'Oil', 65, 6, '5901234123457', front],
        ['3', 'Clay - 100 ml', 99, 4, null, small],
        ['4', 'Clay · 1,5 l', 70.5, 9, null, front],
        ['6', 'Comb · Black', 24.9, 0, null, null],
      ],
    });
  });

  it('takes the WooCommerce sale price only while the sale lasts', () => {
    const row = (id: string, from: string, to: string, sale = '50') =>
      // prettier-ignore
      [id, 'simple', '', '', 'Wax ' + id, '1', '', from, to, '1', '', sale, '80', '', '', '', ''];
    const feed = parseFeed(
      table(
        WOO,
        row('1', '', ''),
        row('2', '2020-01-01 00:00:00', '2020-02-01 23:59:59'),
        row('3', '2999-01-01', ''),
        row('4', '2020-01-01', '2999-01-01'),
        row('5', '', '01/02/2030'),
        row('6', '', '', '1.299'),
      ),
    );
    expect(feed.rows.map((r) => r.price)).toEqual([50, 80, 80, 50, null, null]);
    expect(feed.rows.map((r) => !!r.priceUnclear)).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
    ]);
  });
});

/** The smallest PNG: 1×1 pixel. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);

let ctx: TestContext;
let owner: SignedInUser;
let locationBase: string;
let feedBase: string;
let locationId: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

const shape = (name: string, body: unknown) =>
  expect(registeredResponseSchema(name).safeParse(body).error?.issues ?? []).toEqual([]);

const send = (body: string, type = 'text/csv', who = owner) =>
  ctx.http().post(feedBase).set(who.auth).set('Content-Type', type).send(body);

describe('Importing from a file (…/shop/integrations/feed)', () => {
  beforeEach(async () => {
    await resetState(ctx);
    owner = await signUp(ctx, 'owner@example.com');
    const salon = await createOrgWithLocation(ctx, owner, 'Barber');
    locationId = salon.locationId;
    locationBase = `/v1/organizations/${salon.orgId}/locations/${salon.locationId}`;
    feedBase = `${locationBase}/shop/integrations/feed`;
    // Pictures in the files: a 1×1 PNG at example.com/p.jpg, nothing anywhere else.
    vi.spyOn(dns.promises, 'lookup').mockImplementation((async () => [
      { address: '93.184.215.14', family: 4 },
    ]) as unknown as typeof dns.promises.lookup);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      String(input) === 'https://example.com/p.jpg'
        ? new Response(new Uint8Array(PNG))
        : new Response('nope', { status: 404 }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('N93 replays the original totals when the file batch response was lost', async () => {
    const { body } = await send(CSV).expect(201);
    const batch = () =>
      ctx
        .http()
        .post(`${feedBase}/${body.feedId}/import`)
        .set(owner.auth)
        .set('Idempotency-Key', 'n93-file-batch')
        .send({ items: [{ key: 'GR-1' }] });
    const first = await batch().expect(200);
    expect(first.body.created).toBe(1);
    expect((await batch().expect(200)).body).toEqual(first.body);
    expect(await ctx.prisma.product.count()).toBe(1);
  });

  it.each([
    { scenario: 'without edits', priceGrosze: 8000 },
    { scenario: 'after a write-off', priceGrosze: 8000 },
    { scenario: 'after a manual price change', priceGrosze: 7500 },
  ])('refreshes a legacy file offer $scenario', async ({ scenario, priceGrosze }) => {
    const card = await ctx.prisma.catalogProduct.create({
      data: {
        name: 'Local card',
        description: 'Local description',
        createdByLocationId: locationId,
      },
    });
    const local = {
      name: 'Local oil',
      inSalonShop: false,
      inMarketplace: false,
      catalogProductId: card.id,
    };
    const { id } = await ctx.prisma.product.create({
      data: {
        ...local,
        locationId,
        externalRef: 'feed:OIL-1',
        priceGrosze: 9000,
        stockQuantity: 10,
        country: 'PL',
        currency: 'PLN',
      },
    });
    const url = `${locationBase}/products/${id}`;
    if (scenario === 'after a write-off') {
      await ctx.http().post(`${url}/write-off`).set(owner.auth).send({ quantity: 1 }).expect(200);
    } else if (scenario === 'after a manual price change') {
      await ctx.http().patch(url).set(owner.auth).send({ priceGrosze: 7500 }).expect(200);
    }

    const preview = await send(
      'SKU,Name,Price,Stock,Description\nOIL-1,New oil,80,4,New description\n',
    ).expect(201);
    expect(preview.body.products[0].importedProductId).toBe(id);
    const result = await ctx
      .http()
      .post(`${feedBase}/${preview.body.feedId}/import`)
      .set(owner.auth)
      .send({ items: [{ key: 'OIL-1', online: true }] })
      .expect(200);
    expect(result.body).toMatchObject({ created: 0, updated: 1, cardsCreated: 0, skipped: [] });
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id } })).toMatchObject({
      ...local,
      stockQuantity: 4,
      priceGrosze,
    });
    expect(
      await ctx.prisma.catalogProduct.findUniqueOrThrow({ where: { id: card.id } }),
    ).toMatchObject({ name: card.name, description: card.description });
  });

  it('keeps sales across repeated uploads and blank stock, but accepts a new count including zero', async () => {
    const upload = async (csv: string) => {
      const preview = await send(csv).expect(201);
      const url = feedBase + '/' + preview.body.feedId + '/import';
      await ctx
        .http()
        .post(url)
        .set(owner.auth)
        .send({ items: [{ key: 'A1' }] })
        .expect(200);
      return ctx.prisma.product.findFirstOrThrow({ where: { locationId, externalRef: 'feed:A1' } });
    };
    const file = 'SKU,Name,Price,Stock\nA1,Foam,20,10\n';
    const { id } = await upload(file);
    await ctx
      .http()
      .post(locationBase + '/counter-sales')
      .set(owner.auth)
      .set('Idempotency-Key', 'n68-sale')
      .send({
        items: [{ productId: id, quantity: 3, available: 10, unitPriceGrosze: 2000 }],
        paymentMethod: 'cash',
      })
      .expect(201);
    expect(await upload(file)).toMatchObject({ id, stockQuantity: 7 });
    expect(await upload('SKU,Name,Price,Stock\nA1,Foam,21,\n')).toMatchObject({
      id,
      stockQuantity: 7,
      priceGrosze: 2100,
    });
    expect(await upload('SKU,Name,Price\nA1,Foam,22\n')).toMatchObject({ id, stockQuantity: 7 });
    expect(await upload(file)).toMatchObject({ id, stockQuantity: 7 });
    expect(await ctx.prisma.stockMovement.count({ where: { productId: id } })).toBe(2);
    expect(await upload(file.replace(',10', ',0'))).toMatchObject({ id, stockQuantity: 0 });
  });

  it('shows new products only where asked, and never hides an imported one', async () => {
    const res = await send(CSV).expect(201);
    const seen = async (inSalonShop: boolean, online: boolean) => {
      await ctx
        .http()
        .post(`${feedBase}/${res.body.feedId}/import`)
        .set(owner.auth)
        .send({ items: [{ key: 'GR-1', inSalonShop, online }] })
        .expect(200);
      return ctx.prisma.product.findMany({
        where: { locationId },
        select: { inSalonShop: true, inMarketplace: true },
      });
    };
    expect(await seen(false, false)).toEqual([{ inSalonShop: false, inMarketplace: false }]);
    expect(await seen(false, true)).toEqual([{ inSalonShop: false, inMarketplace: true }]);
    expect(await seen(true, false)).toEqual([{ inSalonShop: true, inMarketplace: true }]);
    expect(await seen(false, false)).toEqual([{ inSalonShop: true, inMarketplace: true }]);
  });

  it('skips a product whose card was unlinked, says why and imports the rest', async () => {
    const unlinked = await ctx.prisma.product.create({
      data: {
        locationId,
        name: 'Comb',
        priceGrosze: 900,
        stockQuantity: 1,
        externalRef: 'feed:GR-1',
        country: 'PL',
        currency: 'PLN',
      },
    });
    const { body } = await send(CSV + '\r\nBIG-1;Szampon;;19.999;1;;').expect(201);
    const load = () =>
      ctx
        .http()
        .post(`${feedBase}/${body.feedId}/import`)
        .set(owner.auth)
        .send({ items: [{ key: 'GR-1' }, { key: 'BIG-1' }, { key: 'OIL-1' }] })
        .expect(200);
    const skipped = [
      { key: 'GR-1', reason: 'CARD_UNLINKED' },
      { key: 'BIG-1', reason: 'PRICE_UNCLEAR' },
    ];
    const first = await load();
    shape('ShopFeedImportResult', first.body);
    expect(first.body).toMatchObject({ created: 1, updated: 0, skipped });
    expect((await load()).body).toMatchObject({ created: 0, updated: 1, skipped });
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: unlinked.id } })).toEqual(
      unlinked,
    );
    expect(await ctx.prisma.stockMovement.count({ where: { productId: unlinked.id } })).toBe(0);
    expect(await ctx.prisma.product.count({ where: { locationId } })).toBe(2);
    expect(await ctx.prisma.catalogProduct.count()).toBe(1);
  });

  it('skips a product saved for another country or currency, and imports the rest', async () => {
    const card = await ctx.prisma.catalogProduct.create({ data: { name: 'Comb' } });
    const foreign = await ctx.prisma.product.create({
      data: {
        locationId,
        name: 'Comb',
        priceGrosze: 900,
        stockQuantity: 1,
        externalRef: 'feed:GR-1',
        catalogProductId: card.id,
        country: 'PL',
        currency: 'EUR',
      },
    });
    const { body } = await send(CSV).expect(201);
    const load = () =>
      ctx
        .http()
        .post(`${feedBase}/${body.feedId}/import`)
        .set(owner.auth)
        .send({ items: [{ key: 'GR-1' }, { key: 'OIL-1' }] });
    const skipped = [{ key: 'GR-1', reason: 'OTHER_MARKET' }];
    const first = await load().expect(200);
    shape('ShopFeedImportResult', first.body);
    expect(first.body).toMatchObject({ created: 1, updated: 0, skipped });
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: foreign.id } })).toEqual(
      foreign,
    );
    expect(await ctx.prisma.stockMovement.count({ where: { productId: foreign.id } })).toBe(0);

    // The whole salon has no usable market: that is no fault of one product, so the import stops.
    await ctx.prisma.location.update({ where: { id: locationId }, data: { currency: 'EUR' } });
    const denied = await load().expect(409);
    expect(denied.body.error.code).toBe('MARKET_UNAVAILABLE');
    // Also when the only chosen product would be skipped for a reason of its own.
    await ctx.prisma.product.update({
      where: { id: foreign.id },
      data: { catalogProductId: null },
    });
    const alone = await ctx
      .http()
      .post(`${feedBase}/${body.feedId}/import`)
      .set(owner.auth)
      .send({ items: [{ key: 'GR-1' }] })
      .expect(409);
    expect(alone.body.error.code).toBe('MARKET_UNAVAILABLE');
  });

  it('shows what was read, imports the ticked rows and renews them from a newer file', async () => {
    const card = await ctx.prisma.catalogProduct.create({
      data: { name: 'Olejek', ean: '5901234123457' },
    });
    const res = await send(CSV).expect(201);
    shape('ShopFeedPreview', res.body);
    expect(res.body.format).toBe('csv');
    expect(res.body.unreadable).toBe(1);
    expect(
      res.body.products.map((p: { key: string; priceGrosze: number | null }) => [
        p.key,
        p.priceGrosze,
      ]),
    ).toEqual([
      ['GR-1', 1200],
      ['OIL-1', 4550],
      // Euro prices in a PLN salon would be wrong prices.
      ['EUR-1', null],
      ['NOPRICE', null],
    ]);
    expect(res.body.products[1]).toMatchObject({ catalogProductId: card.id, stock: 2 });

    const imported = await ctx
      .http()
      .post(`${feedBase}/${res.body.feedId}/import`)
      .set(owner.auth)
      .send({
        items: [
          { key: 'GR-1' },
          { key: 'OIL-1', online: true },
          { key: 'EUR-1' },
          { key: 'NOPRICE' },
          { key: 'NOPE' },
        ],
      })
      .expect(200);
    shape('ShopFeedImportResult', imported.body);
    expect(imported.body).toEqual({
      created: 2,
      updated: 0,
      cardsCreated: 1,
      cardsMatched: 1,
      photosAdded: 0,
      skipped: [
        { key: 'EUR-1', reason: 'OTHER_CURRENCY' },
        { key: 'NOPRICE', reason: 'NO_PRICE' },
        { key: 'NOPE', reason: 'NOT_IN_FEED' },
      ],
    });
    const oil = await ctx.prisma.product.findFirstOrThrow({
      where: { locationId, externalRef: 'feed:OIL-1' },
    });
    expect(oil).toMatchObject({
      priceGrosze: 4550,
      stockQuantity: 2,
      catalogProductId: card.id,
      inSalonShop: true,
      inMarketplace: true,
    });
    expect(
      await ctx.prisma.stockMovement.findFirst({
        where: { productId: oil.id },
        select: { note: true },
      }),
    ).toEqual({ note: 'Plik' });

    // A newer file: the comb costs more now; the same product is renewed, nothing doubles.
    const newer = await send('SKU,Name,Price,Stock\nGR-1,Grzebień,15,4\n').expect(201);
    expect(newer.body.products[0].importedProductId).not.toBeNull();
    const again = await ctx
      .http()
      .post(`${feedBase}/${newer.body.feedId}/import`)
      .set(owner.auth)
      .send({ items: [{ key: 'GR-1' }] })
      .expect(200);
    expect(again.body).toMatchObject({ created: 0, updated: 1 });
    expect(
      await ctx.prisma.product.findFirstOrThrow({ where: { externalRef: 'feed:GR-1' } }),
    ).toMatchObject({ priceGrosze: 1500, stockQuantity: 4 });
    expect(await ctx.prisma.product.count({ where: { locationId } })).toBe(2);
  });

  it('rejects a one MiB CSV record before storing a preview', async () => {
    const row = 'A;Oil;10;' + 'x'.repeat(1024 * 1024);
    expectError(
      (await send('SKU;Name;Price;Description\n' + row).expect(413)).body,
      'FEED_TOO_LARGE',
    );
    expect(await ctx.prisma.shopFeedUpload.count()).toBe(0);
  });

  it.each([5001, 100_000])('limits input even when %i rows repeat the same SKU', async (count) => {
    const csv = 'SKU;Name;Price\n' + 'A;Oil;10\n'.repeat(count);
    expectError((await send(csv).expect(413)).body, 'FEED_TOO_LARGE');
    expect(await ctx.prisma.shopFeedUpload.count()).toBe(0);
  });

  it('limits XML products before removing duplicates', async () => {
    const xml = '<rss>' + '<item><id>A</id><title>Oil</title></item>'.repeat(5001) + '</rss>';
    expectError((await send(xml, 'application/xml').expect(413)).body, 'FEED_TOO_LARGE');
    expect(await ctx.prisma.shopFeedUpload.count()).toBe(0);
  });

  it('still accepts normal files after refusing a 50 MiB upload', async () => {
    expectError((await send('x'.repeat(50 * 1024 * 1024)).expect(413)).body, 'FEED_TOO_LARGE');
    await send(CSV).expect(201);
  });

  it('keeps concurrent BOM and Windows-1250 tab files separate', async () => {
    const [a, b] = await Promise.all([
      send('\ufeffSKU\tName\tPrice\nA\tŻel\t10', 'text/tab-separated-values').expect(201),
      ctx
        .http()
        .post(feedBase)
        .set(owner.auth)
        .set('Content-Type', 'application/octet-stream')
        .send(Buffer.from('SKU\tName\tPrice\nB\t\xafel\t20', 'latin1'))
        .expect(201),
    ]);
    expect(a.body.feedId).not.toBe(b.body.feedId);
    for (const [response, key] of [
      [a, 'A'],
      [b, 'B'],
    ] as const) {
      const file = await ctx.prisma.shopFeedUpload.findUniqueOrThrow({
        where: { id: response.body.feedId },
      });
      expect(file.rows).toMatchObject([{ key, name: 'Żel' }]);
    }
  });

  it('reads deeply wrapped XML without expanding external references', async () => {
    const xml =
      '<!DOCTYPE rss [<!ENTITY note SYSTEM "file:///example.txt">]><rss>' +
      '<group>'.repeat(10000) +
      '<item><id>A</id><title>Oil &note;</title></item>' +
      '</group>'.repeat(10000) +
      '</rss>';
    const preview = await send(xml, 'application/xml').expect(201);
    expect(preview.body.products).toMatchObject([{ key: 'A', name: 'Oil &note;' }]);
  });

  it('does not save a file when the manager was removed during upload', async () => {
    const manager = await signUp(ctx, 'manager@example.com');
    const { organizationId } = await ctx.prisma.location.findUniqueOrThrow({
      where: { id: locationId },
    });
    const membership = await ctx.prisma.membership.create({
      data: {
        userId: manager.userId,
        organizationId,
        role: 'manager',
        locations: { create: [{ locationId }] },
      },
    });
    const access = ctx.app.get(LocationAccessService);
    const writable = access.writable.bind(access);
    vi.spyOn(access, 'writable').mockImplementationOnce(async (...args) => {
      const location = await writable(...args);
      await ctx
        .http()
        .delete(`/v1/organizations/${organizationId}/members/${membership.id}`)
        .set(owner.auth)
        .expect(204);
      return location;
    });
    await send(CSV, 'text/csv', manager).expect(404);
    expect(await ctx.prisma.shopFeedUpload.count()).toBe(0);
  });

  it('accepts 5000 rows and rejects oversized XML', async () => {
    const rows = Array.from({ length: 5000 }, (_, i) => `S${i};Oil;12,50`);
    const preview = await send(['SKU;Name;Price', ...rows].join('\n')).expect(201);
    expect(preview.body.products).toHaveLength(5000);
    const xml = '<rss>' + ' '.repeat(10 * 1024 * 1024) + '</rss>';
    expectError((await send(xml, 'application/xml').expect(413)).body, 'FEED_TOO_LARGE');
  });

  it('leaves a different salon’s card unchanged and never fetches a private image', async () => {
    const other = await signUp(ctx, 'other@example.com');
    const second = await createOrgWithLocation(ctx, other, 'Inny');
    const card = await ctx.prisma.catalogProduct.create({
      data: { name: 'Original', ean: '0859104005028', createdByLocationId: second.locationId },
    });
    const csv =
      'SKU;Name;EAN;Price;Image\nA;Oil;0859104005028;10;\nC;Oil;0859104005028;10;\nB;Comb;;20;https://127.0.0.1/p.jpg';
    const preview = await send(csv).expect(201);
    const url = `${feedBase}/${preview.body.feedId}/import`;
    const items = [{ key: 'A' }, { key: 'C' }, { key: 'B' }];
    await ctx.http().post(url).set(other.auth).send({ items }).expect(404);
    expect(await ctx.prisma.product.count()).toBe(0);
    const result = await ctx.http().post(url).set(owner.auth).send({ items }).expect(200);
    expect(result.body).toMatchObject({ photosAdded: 0, skipped: [] });
    const count = await ctx.prisma.product.count({ where: { locationId } });
    const repeated = await ctx.http().post(url).set(owner.auth).send({ items }).expect(200);
    expect(repeated.body).toMatchObject({ created: 0, photosAdded: 0, skipped: [] });
    expect(await ctx.prisma.product.count({ where: { locationId } })).toBe(count);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(await ctx.prisma.catalogProduct.findUnique({ where: { id: card.id } })).toEqual(card);
  });

  it('takes XML feeds too, and refuses files it cannot read', async () => {
    const google = await send(GOOGLE, 'application/xml').expect(201);
    expect(google.body).toMatchObject({ format: 'google', unreadable: 1 });
    expect(google.body.products[0]).toMatchObject({ key: 'RZ-1', priceGrosze: 5900, stock: 0 });
    // g:image_link becomes the photo of the new card.
    const imported = await ctx
      .http()
      .post(`${feedBase}/${google.body.feedId}/import`)
      .set(owner.auth)
      .send({ items: [{ key: 'RZ-1' }] })
      .expect(200);
    expect(imported.body).toMatchObject({ created: 1, cardsCreated: 1, photosAdded: 1 });
    const card = await ctx.prisma.catalogProduct.findFirstOrThrow({
      where: { ean: '0859104005028' },
      include: { photo: { select: { contentType: true, sizeBytes: true } } },
    });
    expect(card.photo).toEqual({ contentType: 'image/png', sizeBytes: PNG.length });
    const ceneo = await send(CENEO, 'text/xml').expect(201);
    expect(ceneo.body.products[0]).toMatchObject({ key: '501', priceGrosze: 4550, stock: 3 });

    expectError((await send('x', 'image/png').expect(415)).body, 'UNSUPPORTED_FEED');
    expectError((await send('Nazwa;Cena\n;\n').expect(422)).body, 'FEED_EMPTY');
    const huge = ['SKU,Name,Price', ...Array.from({ length: 5001 }, (_, i) => `S${i},P${i},1`)];
    expectError((await send(huge.join('\n')).expect(413)).body, 'FEED_TOO_LARGE');
  });

  it('sweeps day-old previews even when the salon never uploads again', async () => {
    const old = await send(CSV).expect(201);
    const fresh = await send(CSV).expect(201);
    const now = Date.now();
    await ctx.prisma.shopFeedUpload.update({
      where: { id: old.body.feedId },
      data: { createdAt: new Date(now - 24 * 60 * 60_000) },
    });
    vi.spyOn(Date, 'now').mockReturnValue(now);
    await ctx.app.get(ShopFeedService).removeExpired();
    expect(await ctx.prisma.shopFeedUpload.findMany({ select: { id: true } })).toEqual([
      { id: fresh.body.feedId },
    ]);
  });

  it('is for owners and managers of this salon only, and a file is kept for a day', async () => {
    const res = await send(CSV).expect(201);
    const staffUser = await signUp(ctx, 'kasia@example.com');
    const org = await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } });
    await ctx.prisma.membership.create({
      data: {
        userId: staffUser.userId,
        organizationId: org.organizationId,
        role: 'staff',
        locations: { create: [{ locationId }] },
      },
    });
    expectError((await send(CSV, 'text/csv', staffUser).expect(403)).body, 'FORBIDDEN');

    // Another salon cannot import from this salon's file.
    const other = await signUp(ctx, 'other@example.com');
    const second = await createOrgWithLocation(ctx, other, 'Inny');
    await ctx
      .http()
      .post(
        `/v1/organizations/${second.orgId}/locations/${second.locationId}/shop/integrations/feed/${res.body.feedId}/import`,
      )
      .set(other.auth)
      .send({ items: [{ key: 'GR-1' }] })
      .expect(404);

    expect(await ctx.prisma.product.count()).toBe(0);
    expect(await ctx.prisma.shopFeedUpload.count()).toBe(1);
    await ctx.prisma.shopFeedUpload.updateMany({
      data: { createdAt: new Date(Date.now() - 25 * 60 * 60_000) },
    });
    await ctx
      .http()
      .post(`${feedBase}/${res.body.feedId}/import`)
      .set(owner.auth)
      .send({ items: [{ key: 'GR-1' }] })
      .expect(404);
    expect(await ctx.prisma.shopFeedUpload.count()).toBe(0);
    expect(await ctx.prisma.product.count()).toBe(0);
  });
});
