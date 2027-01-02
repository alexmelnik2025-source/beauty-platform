import { takeStock } from '../src/booking/sale-stock';
import dns from 'node:dns';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppException } from '../src/common/app-exception';
import { BaseOrdersService } from '../src/shop/integrations/base-orders.service';
import { BaseApi } from '../src/shop/integrations/base-api';
import { registeredResponseSchema } from '../src/common/openapi';
import { ShopIntegrationsService } from '../src/shop/integrations/integrations.service';
import { fetchProductImage, isPublicAddress } from '../src/shop/integrations/product-photos';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Task Q4 (part 1): "Mój sklep" → "Integracje" → "Base (BaseLinker)": the seller's token is
 * checked and kept encrypted, the catalogue / price group / warehouse are chosen, and the ticked
 * products are imported and joined to the platform catalogue by EAN. Base itself is a stand-in
 * (fetch is replaced in the test): no real token or account is ever used.
 */

let ctx: TestContext;
let owner: SignedInUser;
let staffUser: SignedInUser;
let base: string;
let locationId: string;
let orgId: string;

const TOKEN = '3001234-3005678-DEVONLYFAKETOKEN0000000000';
const OTHER_TOKEN = '3009999-3009999-DEVONLYFAKETOKEN9999999999';

const POMADE_EAN = '0859104005028';

/** What the stand-in Base holds: two catalogues, PLN and EUR price groups, one warehouse. */
const makeBase = () =>
  ({
    getInventories: {
      inventories: [
        {
          inventory_id: 307,
          name: 'Sklep GESTALT',
          price_groups: [105, 106],
          default_price_group: 105,
          warehouses: ['bl_201'],
          default_warehouse: 'bl_201',
        },
        { inventory_id: 308, name: 'Allegro', price_groups: [105], warehouses: ['bl_201'] },
      ],
    },
    getInventoryPriceGroups: {
      price_groups: [
        { price_group_id: 105, name: 'Detal', currency: 'PLN' },
        { price_group_id: 106, name: 'Euro', currency: 'EUR' },
      ],
    },
    getInventoryWarehouses: {
      warehouses: [{ warehouse_type: 'bl', warehouse_id: 201, name: 'Magazyn Wola' }],
    },
    getInventoryProductsList: {
      products: {
        '9001': {
          id: 9001,
          ean: POMADE_EAN,
          sku: 'RZ-PINK',
          name: 'Reuzel Pink Pomade 113 g',
          prices: { '105': 69.99 },
          stock: { bl_201: 12 },
        },
        '9002': {
          id: 9002,
          ean: '5901234123457',
          sku: 'OIL-1',
          name: 'Olejek do brody',
          prices: { '105': '45,50' },
          stock: { bl_201: 3 },
        },
        '9003': { id: 9003, ean: '', sku: 'NOPRICE', name: 'Grzebień', prices: {}, stock: {} },
      },
    },
    getInventoryProductsData: {
      products: {
        '9001': {
          ean: POMADE_EAN,
          sku: 'RZ-PINK',
          manufacturer_id: 12,
          text_fields: {
            name: 'Reuzel Pink Pomade 113 g',
            description: '<p>Mocne utrwalenie,<br>wysoki połysk &amp; zapach wanilii.</p>',
          },
          prices: { '105': 69.99 },
          stock: { bl_201: 12 },
          images: { '0': 'https://example.com/pomade.jpg' },
        },
        '9002': {
          ean: '5901234123457',
          sku: 'OIL-1',
          manufacturer_id: 0,
          text_fields: { name: 'Olejek do brody' },
          prices: { '105': '45,50' },
          stock: { bl_201: 3 },
        },
        '9003': {
          ean: '',
          sku: 'NOPRICE',
          text_fields: { name: 'Grzebień' },
          prices: {},
          stock: {},
        },
      },
    },
    getInventoryManufacturers: { manufacturers: [{ manufacturer_id: 12, name: 'Reuzel' }] },
  }) as Record<string, Record<string, unknown>>;
let fakeBase = makeBase();

/** Calls Base received in this test: [method, token, parameters]. */
let calls: [string, string, Record<string, unknown>][];

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  calls = [];
  fakeBase = makeBase();
  // Picture hosts: example.com is on the internet, intranet.example inside a private network.
  vi.spyOn(dns.promises, 'lookup').mockImplementation((async (host: string) =>
    host === 'intranet.example'
      ? [{ address: '10.0.0.5', family: 4 }]
      : [{ address: '93.184.215.14', family: 4 }]) as unknown as typeof dns.promises.lookup);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (!String(input).startsWith('https://api.baselinker.com/')) {
      throw new Error(`Unexpected fetch ${String(input)}`);
    }
    const form = new URLSearchParams(String(init?.body));
    const method = form.get('method') ?? '';
    const token = new Headers(init?.headers).get('X-BLToken') ?? '';
    calls.push([method, token, JSON.parse(form.get('parameters') ?? '{}')]);
    const json = (body: object) =>
      new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    if (token !== TOKEN && token !== OTHER_TOKEN) {
      return json({ status: 'ERROR', error_code: 'ERROR_BAD_TOKEN', error_message: 'Bad token' });
    }
    const answer = fakeBase[method];
    return answer
      ? json({ status: 'SUCCESS', ...answer })
      : json({ status: 'ERROR', error_code: 'ERROR_UNKNOWN_METHOD', error_message: method });
  });

  owner = await signUp(ctx, 'owner@example.com');
  const salon = await createOrgWithLocation(ctx, owner, 'Barber');
  locationId = salon.locationId;
  orgId = salon.orgId;
  base = `/v1/organizations/${salon.orgId}/locations/${salon.locationId}/shop/integrations/base`;
  staffUser = await signUp(ctx, 'kasia@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: staffUser.userId,
      organizationId: salon.orgId,
      role: 'staff',
      locations: { create: [{ locationId: salon.locationId }] },
    },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The request fails with this status and error code. */
const fails = async (
  req: ReturnType<ReturnType<TestContext['http']>['get']>,
  status: number,
  code: string,
) => expectError((await req.expect(status)).body, code);

const shape = (name: string, body: unknown) =>
  expect(registeredResponseSchema(name).safeParse(body).error?.issues ?? []).toEqual([]);

const connect = async (token = TOKEN) =>
  (await ctx.http().put(base).set(owner.auth).send({ token }).expect(200)).body;

const addManager = async () => {
  const manager = await signUp(ctx, 'manager@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: manager.userId,
      organizationId: orgId,
      role: 'manager',
      locations: { create: [{ locationId }] },
    },
  });
  return manager;
};

// Keep the first HTTP request in flight until a second request has committed.
function duringBaseReply(method: string, action: () => Promise<void>) {
  const answer = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const reply = await answer(input, init);
    if (new URLSearchParams(String(init?.body)).get('method') === method) {
      vi.mocked(fetch).mockImplementation(answer);
      await action();
    }
    return reply;
  });
}

const configure = async () =>
  (
    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ inventoryId: '307', priceGroupId: '105', warehouseId: 'bl_201' })
      .expect(200)
  ).body;

describe('Connecting Base (…/shop/integrations/base)', () => {
  it('rejects a 5000-character token locally and trims a valid one before use', async () => {
    const long = TOKEN.padEnd(5000, 'x');
    const rejected = await ctx.http().put(base).set(owner.auth).send({ token: long }).expect(400);
    expect(JSON.stringify(rejected.body)).not.toContain(TOKEN);
    expect(calls).toEqual([]);
    expect(await ctx.prisma.shopIntegration.count()).toBe(0);
    const status = await connect('  ' + TOKEN + '  ');
    expect(status.tokenHint).toBe(TOKEN.slice(-4));
    expect(JSON.stringify(status)).not.toContain(TOKEN);
    expect(calls).toEqual([['getInventories', TOKEN, {}]]);
  });

  it('allows the assigned manager and refuses reception, specialists and another organization', async () => {
    const manager = await addManager();
    await ctx.http().put(base).set(manager.auth).send({ token: TOKEN }).expect(200);
    await configure();
    const stranger = await signUp(ctx, 'stranger@example.com');
    await createOrgWithLocation(ctx, stranger, 'Other');
    const before = await ctx.prisma.shopIntegration.findFirstOrThrow();
    calls = [];
    for (const role of ['specialist', 'specialist_pro', 'reception', 'stranger'] as const) {
      const foreign = role === 'stranger';
      if (!foreign)
        await ctx.prisma.membership.updateMany({
          where: { userId: staffUser.userId, organizationId: orgId },
          data: { staffAccess: role },
        });
      const auth = foreign ? stranger.auth : staffUser.auth;
      const status = foreign ? 404 : 403;
      await ctx.http().put(base).set(auth).send({ token: OTHER_TOKEN }).expect(status);
      await ctx
        .http()
        .post(base + '/sync')
        .set(auth)
        .expect(status);
      await ctx
        .http()
        .post(base + '/import')
        .set(auth)
        .send({ items: [{ externalId: '9002' }] })
        .expect(status);
      await ctx.http().delete(base).set(auth).expect(status);
    }
    expect(calls).toEqual([]);
    expect(await ctx.prisma.shopIntegration.findFirstOrThrow()).toEqual(before);
    expect(await ctx.prisma.shopSyncRun.count()).toBe(0);
    await ctx
      .http()
      .post(base + '/import')
      .set(manager.auth)
      .send({ items: [{ externalId: '9002' }] })
      .expect(200);
    await ctx
      .http()
      .post(base + '/sync')
      .set(manager.auth)
      .expect(200);
    await ctx.http().delete(base).set(manager.auth).expect(200);
    expect(await ctx.prisma.shopIntegration.count()).toBe(0);
  });

  it.each(['first connection', 'replacement'])(
    'rejects a late token check during %s',
    async (kind) => {
      const manager = await addManager();
      if (kind === 'replacement') await connect();
      duringBaseReply('getInventories', async () => {
        await ctx.http().put(base).set(manager.auth).send({ token: OTHER_TOKEN }).expect(200);
      });
      const late = await ctx.http().put(base).set(owner.auth).send({ token: TOKEN });
      expect(late.status).toBe(409);
      expect(JSON.stringify(late.body)).not.toContain(TOKEN);
      expect(await ctx.prisma.shopIntegration.count()).toBe(1);
      expect((await ctx.http().get(base).set(owner.auth).expect(200)).body.tokenHint).toBe('9999');
      await ctx
        .http()
        .get(base + '/options')
        .set(owner.auth)
        .expect(200);
      expect(calls.at(-1)?.[1]).toBe(OTHER_TOKEN);
    },
  );

  it.each(['catalogue', 'orders'])(
    'discards late %s choices validated with the previous token',
    async (kind) => {
      await connect();
      await configure();
      fakeBase.getOrderStatusList = { statuses: [{ id: 8, name: 'New' }] };
      duringBaseReply(kind === 'orders' ? 'getOrderStatusList' : 'getInventories', async () => {
        await connect(OTHER_TOKEN);
      });
      const late =
        kind === 'orders'
          ? await ctx
              .http()
              .put(base + '/orders')
              .set(owner.auth)
              .send({ enabled: true, newStatusId: '8' })
          : await ctx.http().patch(base).set(owner.auth).send({
              inventoryId: '308',
              priceGroupId: '105',
              warehouseId: 'bl_201',
              syncEveryMinutes: 15,
            });
      expect(late.status).toBe(409);
      expect(await ctx.prisma.shopIntegration.findFirstOrThrow()).toMatchObject({
        tokenHint: '9999',
        inventoryId: '307',
        syncEveryMinutes: 60,
        ordersEnabled: false,
        orderStatusNewId: null,
      });
    },
  );

  it('checks the token with Base, keeps it encrypted and never sends it back', async () => {
    const empty = await ctx.http().get(base).set(owner.auth).expect(200);
    shape('BaseIntegration', empty.body);
    expect(empty.body).toMatchObject({ connected: false, tokenHint: null, importedProducts: 0 });

    await fails(
      ctx.http().put(base).set(owner.auth).send({ token: 'wrong-token-0000000000000' }),
      422,
      'BASE_TOKEN_INVALID',
    );
    expect(await ctx.prisma.shopIntegration.count()).toBe(0);

    const res = await ctx.http().put(base).set(owner.auth).send({ token: TOKEN }).expect(200);
    shape('BaseIntegration', res.body);
    expect(res.body).toMatchObject({
      connected: true,
      tokenHint: '0000',
      tokenReadable: true,
      inventoryId: null,
    });
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
    expect(calls.at(-1)).toEqual(['getInventories', TOKEN, {}]);

    const row = await ctx.prisma.shopIntegration.findFirstOrThrow();
    expect(row.tokenCiphertext).not.toContain(TOKEN);
    expect(row.tokenCiphertext.startsWith('v1.')).toBe(true);
    expect(row.createdByUserId).toBe(owner.userId);

    // A token sealed with another key (the server secret changed) asks to paste it again.
    await ctx.prisma.shopIntegration.update({
      where: { id: row.id },
      data: { tokenCiphertext: 'v1.AAAA.BBBB.CCCC' },
    });
    expect((await ctx.http().get(base).set(owner.auth).expect(200)).body.tokenReadable).toBe(false);
    await fails(ctx.http().get(`${base}/options`).set(owner.auth), 409, 'BASE_RECONNECT');

    // Pasting a token again replaces it.
    expect((await connect(OTHER_TOKEN)).tokenHint).toBe('9999');
    expect(await ctx.prisma.shopIntegration.count()).toBe(1);
  });

  it('is for owners and managers only, and only of their own salon', async () => {
    await fails(ctx.http().get(base).set(staffUser.auth), 403, 'FORBIDDEN');
    await fails(ctx.http().put(base).set(staffUser.auth).send({ token: TOKEN }), 403, 'FORBIDDEN');
    const stranger = await signUp(ctx, 'stranger@example.com');
    await createOrgWithLocation(ctx, stranger, 'Inny');
    await fails(ctx.http().get(base).set(stranger.auth), 404, 'NOT_FOUND');
    await ctx.http().get(base).expect(401);
  });

  it('lists catalogues, price groups and warehouses, and takes only a sensible choice', async () => {
    await fails(ctx.http().get(`${base}/options`).set(owner.auth), 409, 'BASE_NOT_CONNECTED');
    await connect();
    const options = await ctx.http().get(`${base}/options`).set(owner.auth).expect(200);
    shape('BaseOptions', options.body);
    expect(options.body.inventories[0]).toEqual({
      id: '307',
      name: 'Sklep GESTALT',
      priceGroupIds: ['105', '106'],
      defaultPriceGroupId: '105',
      warehouseIds: ['bl_201'],
      defaultWarehouseId: 'bl_201',
    });
    expect(options.body.priceGroups).toEqual([
      { id: '105', name: 'Detal', currency: 'PLN', matchesSalon: true },
      { id: '106', name: 'Euro', currency: 'EUR', matchesSalon: false },
    ]);
    expect(options.body.warehouses).toEqual([{ id: 'bl_201', name: 'Magazyn Wola' }]);

    const choose = (body: object) => ctx.http().patch(base).set(owner.auth).send(body);
    const good = { inventoryId: '307', priceGroupId: '105', warehouseId: 'bl_201' };
    await fails(choose({ ...good, inventoryId: '999' }), 422, 'BASE_INVALID_CHOICE');
    // Euro prices for a PLN salon would be wrong prices.
    await fails(choose({ ...good, priceGroupId: '106' }), 422, 'BASE_INVALID_CHOICE');
    await fails(choose({ ...good, warehouseId: 'bl_999' }), 422, 'BASE_INVALID_CHOICE');
    // The second catalogue does not have the EUR group at all.
    await fails(
      choose({ ...good, inventoryId: '308', priceGroupId: '106' }),
      422,
      'BASE_INVALID_CHOICE',
    );

    const res = await choose(good).expect(200);
    expect(res.body).toMatchObject({
      inventoryId: '307',
      inventoryName: 'Sklep GESTALT',
      priceGroupId: '105',
      warehouseId: 'bl_201',
      lastImportAt: null,
    });
  });
});

describe('Importing products from Base', () => {
  it('E063 imports visible text, bounded stock and spaced barcodes, keeping manual names', async () => {
    await connect();
    await configure();
    const products = fakeBase.getInventoryProductsData!.products as Record<string, object>;
    products['9001'] = {
      text_fields: {
        name: 'A'.repeat(300),
        description: '<style>.sale {color:red}</style><p>Oil &amp; wax</p><script>track()</script>',
      },
      ean: '0 859104 005028',
      prices: { '105': 12.346 },
      stock: { bl_201: -5 },
    };
    products['9002'] = { prices: { '105': 25 } };
    products['9003'] = { name: 'Comb', prices: { '105': -1 } };
    products['9004'] = { name: 'Wax', prices: { '105': 2 }, stock: { bl_201: 1000000 } };
    const items = Object.keys(products).map((externalId) => ({ externalId }));
    const run = () =>
      ctx
        .http()
        .post(base + '/import')
        .set(owner.auth)
        .send({ items })
        .expect(200);
    expect((await run()).body).toMatchObject({
      created: 2,
      skipped: [
        { externalId: '9002', reason: 'NO_NAME' },
        { externalId: '9003', reason: 'NO_PRICE' },
      ],
    });
    const oil = await ctx.prisma.product.findFirstOrThrow({
      where: { locationId, externalRef: 'base:307:9001' },
      include: { catalogProduct: true },
    });
    expect(oil).toMatchObject({
      name: 'A'.repeat(120),
      barcode: POMADE_EAN,
      priceGrosze: 1235,
      stockQuantity: 0,
    });
    expect(
      await ctx.prisma.product.findFirstOrThrow({ where: { locationId, name: 'Wax' } }),
    ).toMatchObject({ stockQuantity: 100000 });
    await ctx
      .http()
      .patch(base.split('/shop/')[0] + '/products/' + oil.id)
      .set(owner.auth)
      .send({ name: 'Local oil' })
      .expect(200);
    expect((await run()).body).toMatchObject({ updated: 2 });
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: oil.id } })).toMatchObject({
      name: 'Local oil',
    });
    expect(oil.catalogProduct?.description).toBe('Oil & wax');
  });

  it('shows a page of the catalogue with prices, stock and the matching card', async () => {
    await connect();
    await fails(ctx.http().get(`${base}/products`).set(owner.auth), 409, 'BASE_NOT_CONFIGURED');
    await configure();
    // The pomade is already in the platform catalogue (another salon made the card).
    const card = await ctx.prisma.catalogProduct.create({
      data: { name: 'Reuzel Pink Pomade', brand: 'Reuzel', ean: POMADE_EAN },
    });

    const res = await ctx.http().get(`${base}/products`).set(owner.auth).expect(200);
    shape('BaseProducts', res.body);
    expect(res.body.page).toBe(1);
    expect(res.body.hasMore).toBe(false);
    expect(calls.at(-1)).toEqual([
      'getInventoryProductsList',
      TOKEN,
      { inventory_id: 307, page: 1 },
    ]);
    expect(res.body.products).toEqual([
      {
        externalId: '9001',
        name: 'Reuzel Pink Pomade 113 g',
        ean: POMADE_EAN,
        sku: 'RZ-PINK',
        priceGrosze: 6999,
        stock: 12,
        importedProductId: null,
        catalogProductId: card.id,
      },
      {
        externalId: '9002',
        name: 'Olejek do brody',
        ean: '5901234123457',
        sku: 'OIL-1',
        priceGrosze: 4550,
        stock: 3,
        importedProductId: null,
        catalogProductId: null,
      },
      {
        externalId: '9003',
        name: 'Grzebień',
        ean: null,
        sku: 'NOPRICE',
        priceGrosze: null,
        stock: 0,
        importedProductId: null,
        catalogProductId: null,
      },
    ]);
  });

  it('lists a product given under two keys once and keeps every grosz of its price', async () => {
    await connect();
    await configure();
    const listed = { id: 9001, name: 'Pomade', prices: { 105: 1.005 }, stock: {} };
    fakeBase.getInventoryProductsList = { products: { 9001: listed, copy: listed } };
    const res = await ctx.http().get(`${base}/products`).set(owner.auth).expect(200);
    expect(res.body.products).toMatchObject([{ externalId: '9001', priceGrosze: 101 }]);
  });

  it('refuses to import prices if the configured group has switched currency', async () => {
    await connect();
    await configure();
    fakeBase.getInventoryPriceGroups = {
      price_groups: [{ price_group_id: 105, name: 'Detal', currency: 'EUR' }],
    };
    await fails(
      ctx
        .http()
        .post(base + '/import')
        .set(owner.auth)
        .send({ items: [{ externalId: '9001' }] }),
      409,
      'MARKET_UNAVAILABLE',
    );
    expect(await ctx.prisma.product.count()).toBe(0);
  });

  it('shows new products only where asked, and never hides an imported one', async () => {
    await connect();
    await configure();
    const seen = async (inSalonShop: boolean, online: boolean) => {
      await ctx
        .http()
        .post(base + '/import')
        .set(owner.auth)
        .send({ items: [{ externalId: '9001', inSalonShop, online }] })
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

  it('skips a product saved for another country or currency, and imports the rest', async () => {
    await connect();
    await configure();
    const card = await ctx.prisma.catalogProduct.create({
      data: { name: 'Reuzel Pink Pomade 113 g', ean: POMADE_EAN },
    });
    const foreign = await ctx.prisma.product.create({
      data: {
        locationId,
        name: 'Pomade',
        priceGrosze: 900,
        externalRef: 'base:307:9001',
        catalogProductId: card.id,
        country: 'PL',
        currency: 'EUR',
      },
    });
    const load = () =>
      ctx
        .http()
        .post(base + '/import')
        .set(owner.auth)
        .send({ items: ['9001', '9002'].map((externalId) => ({ externalId })) });
    const skipped = [{ externalId: '9001', reason: 'OTHER_MARKET' }];
    const first = await load().expect(200);
    shape('BaseImportResult', first.body);
    expect(first.body).toMatchObject({ created: 1, updated: 0, skipped });
    expect((await load().expect(200)).body).toMatchObject({ created: 0, updated: 1, skipped });
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: foreign.id } })).toEqual(
      foreign,
    );

    // The whole salon has no usable market: that is no fault of one product, so the import stops.
    await ctx.prisma.location.update({ where: { id: locationId }, data: { currency: 'EUR' } });
    await fails(load(), 409, 'MARKET_UNAVAILABLE');
  });

  it('gives one error and writes nothing when the salon has no market, even for conflicts', async () => {
    await connect();
    await configure();
    // Alone this product would only be sent for a review of its code.
    await ctx.prisma.catalogProduct.create({
      data: { name: 'Reuzel Pink Pomade 35 g', ean: POMADE_EAN },
    });
    await ctx.prisma.location.update({ where: { id: locationId }, data: { currency: 'EUR' } });
    for (const ids of [['9001'], ['9001', '9002'], ['9003']])
      await fails(
        ctx
          .http()
          .post(base + '/import')
          .set(owner.auth)
          .send({ items: ids.map((externalId) => ({ externalId })) }),
        409,
        'MARKET_UNAVAILABLE',
      );
    expect(await ctx.prisma.product.count()).toBe(0);
    expect(await ctx.prisma.catalogProduct.count()).toBe(1);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'catalog.review' } })).toBe(0);
  });

  it('skips products under review or unlinked from their card and imports the rest', async () => {
    await connect();
    await configure();
    const products = fakeBase.getInventoryProductsData!.products as Record<string, object>;
    products['9003'] = { ...products['9003'], prices: { '105': 20 } };
    // The same code already belongs to a package of another size.
    const card = await ctx.prisma.catalogProduct.create({
      data: { name: 'Reuzel Pink Pomade 35 g', ean: POMADE_EAN },
    });
    const unlinked = await ctx.prisma.product.create({
      data: {
        locationId,
        name: 'Oil',
        priceGrosze: 900,
        externalRef: 'base:307:9002',
        country: 'PL',
        currency: 'PLN',
      },
    });
    const load = () =>
      ctx
        .http()
        .post(base + '/import')
        .set(owner.auth)
        .send({ items: ['9001', '9002', '9003'].map((externalId) => ({ externalId })) })
        .expect(200);
    const skipped = [
      { externalId: '9001', reason: 'CATALOG_REVIEW' },
      { externalId: '9002', reason: 'CARD_UNLINKED' },
    ];
    const first = await load();
    shape('BaseImportResult', first.body);
    expect(first.body).toMatchObject({ created: 1, updated: 0, cardsCreated: 1, skipped });
    expect((await load()).body).toMatchObject({ created: 0, updated: 1, cardsCreated: 0, skipped });

    // Nothing of the skipped ones is written, except the one request to look at the code.
    expect(await ctx.prisma.product.findMany({ where: { externalRef: 'base:307:9001' } })).toEqual(
      [],
    );
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: unlinked.id } })).toEqual(
      unlinked,
    );
    expect(await ctx.prisma.catalogProduct.findUniqueOrThrow({ where: { id: card.id } })).toEqual(
      card,
    );
    expect(await ctx.prisma.product.count()).toBe(2);
    expect(await ctx.prisma.catalogProduct.count()).toBe(2);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'catalog.review' } })).toBe(1);
    expect(await ctx.prisma.shopSyncRun.findFirst()).toMatchObject({ errorCode: null });
  });

  it('imports only the ticked products, joins cards by EAN and renews them next time', async () => {
    await connect();
    await configure();
    const card = await ctx.prisma.catalogProduct.create({
      data: { name: 'Reuzel Pink Pomade', brand: 'Reuzel', ean: POMADE_EAN },
    });
    // The salon already wrote the beard oil by hand with the same code: it is joined, not doubled.
    const own = await ctx.prisma.product.create({
      data: {
        country: 'PL',
        currency: 'PLN',
        locationId,
        name: 'Olejek',
        priceGrosze: 4000,
        barcode: '5901234123457',
      },
    });

    const res = await ctx
      .http()
      .post(`${base}/import`)
      .set(owner.auth)
      .send({
        items: [
          { externalId: '9001', online: true },
          { externalId: '9002' },
          { externalId: '9003' },
          { externalId: '777' },
        ],
      })
      .expect(200);
    shape('BaseImportResult', res.body);
    expect(res.body).toEqual({
      created: 1,
      updated: 1,
      cardsCreated: 1,
      cardsMatched: 1,
      // The stand-in has no picture at the pomade's address: the import goes on without it.
      photosAdded: 0,
      skipped: [
        { externalId: '9003', reason: 'NO_PRICE' },
        { externalId: '777', reason: 'NOT_IN_BASE' },
      ],
    });
    expect(calls.find((c) => c[0] === 'getInventoryProductsData')?.[2]).toEqual({
      inventory_id: 307,
      products: [9001, 9002, 9003, 777],
    });

    const pomade = await ctx.prisma.product.findFirstOrThrow({
      where: { locationId, externalRef: 'base:307:9001' },
    });
    expect(pomade).toMatchObject({
      country: 'PL',
      currency: 'PLN',
      name: 'Reuzel Pink Pomade 113 g',
      priceGrosze: 6999,
      stockQuantity: 12,
      barcode: POMADE_EAN,
      catalogProductId: card.id,
      inSalonShop: true,
      inMarketplace: true,
      active: true,
    });
    const oil = await ctx.prisma.product.findUniqueOrThrow({
      where: { id: own.id },
      include: { catalogProduct: true },
    });
    expect(oil).toMatchObject({
      externalRef: 'base:307:9002',
      priceGrosze: 4550,
      stockQuantity: 3,
      inSalonShop: true,
      inMarketplace: false,
    });
    expect(oil.catalogProduct).toMatchObject({
      name: 'Olejek do brody',
      ean: '5901234123457',
      brand: null,
      createdByLocationId: locationId,
    });
    expect(await ctx.prisma.product.count({ where: { locationId } })).toBe(2);
    // The stock that came from Base is in the product's history.
    expect(
      await ctx.prisma.stockMovement.findMany({
        where: { productId: pomade.id },
        select: { kind: true, change: true, quantityAfter: true, note: true },
      }),
    ).toEqual([{ kind: 'correction', change: 12, quantityAfter: 12, note: 'Base' }]);

    const status = await ctx.http().get(base).set(owner.auth).expect(200);
    expect(status.body.importedProducts).toBe(2);
    expect(status.body.lastImportAt).not.toBeNull();

    // The salon's page shows them; only the pomade goes to "Sklep".
    const list = await ctx.http().get(`${base}/products`).set(owner.auth).expect(200);
    expect(list.body.products[0].importedProductId).toBe(pomade.id);
    expect(list.body.products[1].importedProductId).toBe(own.id);

    // Next import: the price in Base changed, the same product is renewed, nothing doubles.
    const pomadeInBase = (
      fakeBase.getInventoryProductsData?.products as Record<
        string,
        { prices: object; stock: object }
      >
    )['9001'];
    if (!pomadeInBase) throw new Error('the stand-in has no pomade');
    const before = structuredClone(pomadeInBase);
    pomadeInBase.prices = { '105': 59.0 };
    pomadeInBase.stock = { bl_201: 10 };
    try {
      const again = await ctx
        .http()
        .post(`${base}/import`)
        .set(owner.auth)
        .send({ items: [{ externalId: '9001', online: false }] })
        .expect(200);
      expect(again.body).toMatchObject({
        created: 0,
        updated: 1,
        cardsCreated: 0,
        cardsMatched: 0,
      });
    } finally {
      Object.assign(pomadeInBase, before);
    }
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: pomade.id } })).toMatchObject({
      priceGrosze: 5900,
      stockQuantity: 10,
      // Switched off for new products: the one already in "Sklep" stays there.
      inMarketplace: true,
    });
    expect(await ctx.prisma.product.count({ where: { locationId } })).toBe(2);
  });

  it('makes a new card with the maker and a plain-text description when none matches', async () => {
    await connect();
    await configure();
    const res = await ctx
      .http()
      .post(`${base}/import`)
      .set(owner.auth)
      .send({ items: [{ externalId: '9001' }] })
      .expect(200);
    expect(res.body).toMatchObject({ created: 1, cardsCreated: 1, cardsMatched: 0 });
    const card = await ctx.prisma.catalogProduct.findUniqueOrThrow({ where: { ean: POMADE_EAN } });
    expect(card).toMatchObject({
      name: 'Reuzel Pink Pomade 113 g',
      brand: 'Reuzel',
      description: 'Mocne utrwalenie,\nwysoki połysk & zapach wanilii.',
      createdByLocationId: locationId,
    });
    // Nothing goes online unless ticked.
    expect(
      await ctx.prisma.product.findFirstOrThrow({ where: { externalRef: 'base:307:9001' } }),
    ).toMatchObject({ inSalonShop: true, inMarketplace: false });
  });

  it('is not stopped by a code in the price field or half an emoji, now or at a renewal', async () => {
    await ctx.prisma.catalogProduct.create({
      data: { name: 'Reuzel Pink Pomade', ean: POMADE_EAN },
    });
    const details = fakeBase.getInventoryProductsData as {
      products: Record<string, Record<string, unknown>>;
    };
    details.products['9001']!.prices = { '105': 5901234123457 };
    details.products['9002']!.text_fields = { name: 'Olejek\u0000 do brody \ud83e' };
    details.products['9002']!.stock = { bl_201: -2.5 };
    const list = fakeBase.getInventoryProductsList as typeof details;
    // Excel took the first zero; the catalogue has the code with it.
    list.products['9001']!.ean = POMADE_EAN.slice(1);
    await connect();
    await configure();
    const page = await ctx.http().get(`${base}/products`).set(owner.auth).expect(200);
    expect(page.body.products[0].catalogProductId).not.toBeNull();
    const importBoth = () =>
      ctx
        .http()
        .post(`${base}/import`)
        .set(owner.auth)
        .send({ items: [{ externalId: '9001' }, { externalId: '9002' }] })
        .expect(200);
    expect((await importBoth()).body).toMatchObject({
      created: 1,
      skipped: [{ externalId: '9001', reason: 'NO_PRICE' }],
    });
    expect(await ctx.prisma.product.findFirstOrThrow()).toMatchObject({
      name: 'Olejek do brody',
      stockQuantity: 0,
    });

    details.products['9001']!.prices = { '105': 69.99 };
    expect((await importBoth()).body).toMatchObject({ created: 1, updated: 1, skipped: [] });
    list.products['9001']!.prices = { '105': 5901234123457 };
    list.products['9002']!.prices = { '105': 47 };
    const run = await ctx.http().post(`${base}/sync`).set(owner.auth).expect(200);
    expect(run.body).toMatchObject({ checked: 2, errorCode: null });
    expect(
      await ctx.prisma.product.findMany({
        select: { priceGrosze: true },
        orderBy: { priceGrosze: 'asc' },
      }),
    ).toEqual([{ priceGrosze: 4700 }, { priceGrosze: 6999 }]);
  });

  it('skips a price of 0, and a renewal keeps the last good price with the new stock', async () => {
    const details = fakeBase.getInventoryProductsData as {
      products: Record<string, Record<string, unknown>>;
    };
    const list = fakeBase.getInventoryProductsList as typeof details;
    details.products['9002']!.prices = { '105': 0 };
    list.products['9002']!.prices = { '105': '0,00' };
    await connect();
    await configure();
    const page = await ctx.http().get(`${base}/products`).set(owner.auth).expect(200);
    expect(page.body.products[1].priceGrosze).toBeNull();
    const importBoth = () =>
      ctx
        .http()
        .post(`${base}/import`)
        .set(owner.auth)
        .send({ items: [{ externalId: '9002' }, { externalId: '9001' }] })
        .expect(200);
    expect((await importBoth()).body).toMatchObject({
      created: 1,
      skipped: [{ externalId: '9002', reason: 'NO_PRICE' }],
    });
    details.products['9002']!.prices = { '105': 45.5 };
    expect((await importBoth()).body).toMatchObject({ created: 1, updated: 1, skipped: [] });

    list.products['9002']!.stock = { bl_201: 8 };
    list.products['9001']!.prices = { '105': 71 };
    const run = await ctx.http().post(`${base}/sync`).set(owner.auth).expect(200);
    expect(run.body).toMatchObject({ checked: 2, changed: 2, errorCode: null });
    expect(
      await ctx.prisma.product.findMany({
        select: { priceGrosze: true, stockQuantity: true },
        orderBy: { priceGrosze: 'asc' },
      }),
    ).toEqual([
      { priceGrosze: 4550, stockQuantity: 8 },
      { priceGrosze: 7100, stockQuantity: 12 },
    ]);
  });

  it('refuses to import before the choices, and forgets the token on disconnect', async () => {
    const send = () =>
      ctx
        .http()
        .post(`${base}/import`)
        .set(owner.auth)
        .send({ items: [{ externalId: '9001' }] });
    await fails(send(), 409, 'BASE_NOT_CONNECTED');
    await connect();
    await fails(send(), 409, 'BASE_NOT_CONFIGURED');
    await fails(
      ctx
        .http()
        .post(`${base}/import`)
        .set(owner.auth)
        .send({ items: [{ externalId: '9001' }, { externalId: '9001' }] }),
      400,
      'VALIDATION_ERROR',
    );
    await configure();
    await send().expect(200);

    const res = await ctx.http().delete(base).set(owner.auth).expect(200);
    expect(res.body).toMatchObject({ connected: false, tokenHint: null, importedProducts: 1 });
    expect(await ctx.prisma.shopIntegration.count()).toBe(0);
    // The imported product stays the salon's own.
    expect(await ctx.prisma.product.count({ where: { externalRef: 'base:307:9001' } })).toBe(1);
  });

  it('tells the seller when Base answers with its own error', async () => {
    await connect();
    await configure();
    const original = fakeBase.getInventoryProductsList ?? {};
    delete fakeBase.getInventoryProductsList;
    try {
      await fails(ctx.http().get(`${base}/products`).set(owner.auth), 502, 'BASE_ERROR');
    } finally {
      fakeBase.getInventoryProductsList = original;
    }
  });
});

describe('Renewing prices and stock from Base (part 2)', () => {
  const importBoth = () =>
    ctx
      .http()
      .post(`${base}/import`)
      .set(owner.auth)
      .send({ items: [{ externalId: '9001' }, { externalId: '9002' }] })
      .expect(200);

  /** The seller changes its Base: a new price and stock for the pomade, the oil is gone. */
  const changeBase = () => {
    const list = fakeBase.getInventoryProductsList?.products as Record<
      string,
      { prices: object; stock: object }
    >;
    if (!list['9001']) throw new Error('the stand-in has no pomade');
    list['9001'].prices = { '105': 59 };
    list['9001'].stock = { bl_201: 7 };
    delete list['9002'];
    delete (fakeBase.getInventoryProductsData!.products as Record<string, unknown>)['9002'];
  };

  const sync = () => ctx.http().post(`${base}/sync`).set(owner.auth);
  const stock = () =>
    ctx.prisma.product.findMany({
      where: { locationId },
      select: { stockQuantity: true },
      orderBy: { externalRef: 'asc' },
    });

  describe('Base stock outbox (N66)', () => {
    const method = 'updateInventoryProductsStock';
    const writes = () => calls.filter(([name]) => name === method).map(([, , params]) => params);
    const salon = () => base.split('/shop/')[0];
    const pending = () =>
      ctx.prisma.baseStockOutbox.findMany({
        where: { confirmedAt: null },
        include: { movement: true },
        orderBy: { movementId: 'asc' },
      });
    const renew = async () => {
      await ctx.prisma.shopIntegration.updateMany({ data: { lastSyncAt: null } });
      return (await sync().expect(200)).body;
    };
    const reported = (quantity: number) => {
      const products = fakeBase.getInventoryProductsList!.products as Record<
        string,
        { stock: object }
      >;
      products['9001']!.stock = { bl_201: quantity };
    };
    const enableWrites = () => {
      vi.spyOn(ctx.app.get(BaseApi), 'stockWritesEnabled', 'get').mockReturnValue(true);
      fakeBase[method] = { counter: 1, warnings: {} };
    };
    let productId: string;
    const writeOff = (user = owner) =>
      ctx
        .http()
        .post(salon() + '/products/' + productId + '/write-off')
        .set(user.auth)
        .send({ quantity: 1 });
    beforeEach(async () => {
      await connect();
      await configure();
      await importBoth();
      productId = (
        await ctx.prisma.product.findFirstOrThrow({ where: { externalRef: 'base:307:9001' } })
      ).id;
      expect(await ctx.prisma.baseStockOutbox.count()).toBe(0);
    });

    it('keeps a counter sale through retries, reimport and scheduled preview, then returns it once', async () => {
      const sell = () =>
        ctx
          .http()
          .post(salon() + '/counter-sales')
          .set(owner.auth)
          .set('Idempotency-Key', 'n66-sale')
          .send({
            paymentMethod: 'cash',
            items: [{ productId, quantity: 2, available: 12, unitPriceGrosze: 6999 }],
          })
          .expect(201);
      const [first, second] = await Promise.all([sell(), sell()]);
      expect(first.body.id).toBe(second.body.id);
      await importBoth();
      expect((await stock())[0]?.stockQuantity).toBe(10);
      reported(11);
      expect(await ctx.app.get(ShopIntegrationsService).syncDue()).toBe(1);
      expect((await stock())[0]?.stockQuantity).toBe(9);
      expect(await pending()).toMatchObject([
        {
          productId,
          baseBefore: 11,
          target: 9,
          attemptedAt: null,
          movement: { kind: 'sale', change: -2 },
        },
      ]);
      expect((await renew()).errorCode).toBeNull();
      expect((await stock())[0]?.stockQuantity).toBe(9);
      const cancel = () =>
        ctx
          .http()
          .post(salon() + '/counter-sales/' + first.body.id + '/cancel')
          .set(owner.auth)
          .expect(200);
      await Promise.all([cancel(), cancel()]);
      await renew();
      expect((await stock())[0]?.stockQuantity).toBe(11);
      expect((await pending()).map((row) => row.movement.change)).toEqual([-2, 2]);
      expect(writes()).toEqual([]);
    });

    it('rolls back the movement and outbox together and ignores unrelated products', async () => {
      await expect(
        ctx.prisma.$transaction(async (tx) => {
          await takeStock(tx, { id: productId, stockQuantity: 12 }, 1, owner.userId);
          expect(await tx.baseStockOutbox.count()).toBe(1);
          throw new Error('rollback');
        }),
      ).rejects.toThrow('rollback');
      expect((await stock())[0]?.stockQuantity).toBe(12);
      expect(await ctx.prisma.stockMovement.count({ where: { kind: 'sale' } })).toBe(0);
      await ctx
        .http()
        .post(salon() + '/products')
        .set(owner.auth)
        .send({ name: 'Local', priceGrosze: 100, stockQuantity: 2 })
        .expect(201);
      expect(await pending()).toHaveLength(0);
    });

    it('sends one absolute count for a batch and leaves later movements unconfirmed', async () => {
      enableWrites();
      await writeOff().expect(200);
      await ctx
        .http()
        .post(salon() + '/products/' + productId + '/restock')
        .set(owner.auth)
        .send({ quantity: 3 })
        .expect(200);
      await ctx
        .http()
        .post(salon() + '/products/stocktake')
        .set(owner.auth)
        .send({ counts: [{ productId, quantity: 13, expectedQuantity: 14 }] })
        .expect(200);
      expect((await pending()).map((row) => row.movement.change)).toEqual([-1, 3, -1]);
      duringBaseReply(method, async () => {
        await writeOff().expect(200);
      });
      expect((await renew()).errorCode).toBeNull();
      expect(writes()).toEqual([{ inventory_id: 307, products: { '9001': { bl_201: 13 } } }]);
      expect(await pending()).toMatchObject([{ attemptedAt: null, movement: { change: -1 } }]);
      reported(13);
      await renew();
      reported(12);
      await renew();
      expect((await stock())[0]?.stockQuantity).toBe(12);
      expect(writes()).toHaveLength(2);
      expect(await pending()).toHaveLength(0);
    });

    it.each([true, false])(
      'reconciles an unconfirmed request before retrying (applied: %s)',
      async (applied) => {
        enableWrites();
        await writeOff().expect(200);
        fakeBase[method] = { counter: 0, warnings: { '9001': 'unconfirmed' } };
        expect((await renew()).errorCode).toBe('BASE_ERROR');
        expect(await pending()).toMatchObject([{ target: 11, attemptedAt: expect.any(Date) }]);
        fakeBase[method] = { counter: 1 };
        if (applied) reported(11);
        expect((await renew()).errorCode).toBeNull();
        expect(writes()).toHaveLength(applied ? 1 : 2);
        expect(writes().at(-1)).toEqual({
          inventory_id: 307,
          products: { '9001': { bl_201: 11 } },
        });
        expect((await stock())[0]?.stockQuantity).toBe(11);
        expect(await pending()).toHaveLength(0);
      },
    );

    it('does not guess when a lost reply is followed by a different warehouse count', async () => {
      enableWrites();
      await writeOff().expect(200);
      duringBaseReply(method, async () => {
        throw new Error('lost reply');
      });
      expect((await renew()).errorCode).toBe('BASE_UNREACHABLE');
      reported(8);
      await renew();
      expect(writes()).toHaveLength(1);
      expect((await stock())[0]?.stockQuantity).toBe(11);
      expect(await pending()).toMatchObject([{ baseBefore: 12, target: 11 }]);
    });

    it.each([true, false])(
      'does not replay into another account (disconnect: %s)',
      async (disconnect) => {
        enableWrites();
        await writeOff().expect(200);
        if (disconnect) await ctx.http().delete(base).set(owner.auth).expect(200);
        await connect(OTHER_TOKEN);
        await configure();
        await renew();
        expect((await stock())[0]?.stockQuantity).toBe(11);
        expect(await pending()).toHaveLength(1);
        expect(writes()).toEqual([]);
      },
    );

    it('keeps shop edits separate from the right to sync a connection', async () => {
      enableWrites();
      const manager = await addManager();
      const member = { userId: staffUser.userId, organizationId: orgId };
      await writeOff(staffUser).expect(403);
      await ctx.prisma.membership.updateMany({
        where: member,
        data: { staffAccess: 'specialist_pro', permissionOverrides: { manageShop: true } },
      });
      await writeOff(staffUser).expect(200);
      const send = (user: SignedInUser) =>
        ctx
          .http()
          .post(base + '/sync')
          .set(user.auth);
      await send(staffUser).expect(403);
      await ctx.prisma.membership.deleteMany({ where: member });
      await send(staffUser).expect(404);
      const other = await ctx
        .http()
        .post('/v1/organizations/' + orgId + '/locations')
        .set(owner.auth)
        .send({ ...LOCATION, name: 'Second' })
        .expect(201);
      await ctx
        .http()
        .post(base.replace(locationId, other.body.id) + '/sync')
        .set(manager.auth)
        .expect(404);
      expect(writes()).toHaveLength(0);
      await send(manager).expect(200);
      expect(writes()).toHaveLength(1);
    });

    describe('"Kto liczy towar" and "Nie zgadza się" (N67)', () => {
      const screen = async (user = owner) =>
        (await ctx.http().get(`${base}/stock`).set(user.auth).expect(200)).body;
      const master = (value: string, user = owner) =>
        ctx.http().put(`${base}/stock/master`).set(user.auth).send({ master: value });
      const choose = (body: object, user = owner, id = productId) =>
        ctx.http().post(`${base}/stock/${id}/resolve`).set(user.auth).send(body);
      const count = async () =>
        (await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;

      it('shows what waits for Base and what it already has, and sends nothing', async () => {
        shape('BaseStock', await screen());
        await writeOff().expect(200);
        expect(await screen()).toMatchObject({
          master: 'base',
          sending: false,
          waiting: 1,
          queue: [{ kind: 'write_off', change: -1, status: 'waiting', attempts: 0, target: null }],
          differences: [],
        });
        await renew();
        expect((await screen()).queue).toMatchObject([{ baseBefore: 12, target: 11 }]);
        reported(11);
        await renew();
        expect(await screen()).toMatchObject({
          waiting: 0,
          queue: [{ status: 'inBase', attempts: 0 }],
          differences: [],
        });
        expect(writes()).toEqual([]);
      });

      it('keeps the salon’s count where VIBNI counts, also at a repeated import', async () => {
        expect((await master('vibni').expect(200)).body).toMatchObject({ master: 'vibni' });
        await writeOff().expect(200);
        reported(9);
        await renew();
        const data = fakeBase.getInventoryProductsData!.products as Record<
          string,
          { stock: object }
        >;
        data['9001']!.stock = { bl_201: 9 };
        await importBoth();
        // Base has 9 and does not know of the one written off.
        expect(await count()).toBe(11);
        expect((await screen()).differences).toMatchObject([{ productId, vibni: 11, base: 8 }]);
        // The price still comes from Base, and a later sale changes both sides alike.
        await writeOff().expect(200);
        expect((await screen()).differences).toMatchObject([{ vibni: 10, base: 7 }]);
        // A product that left the catalogue keeps its pieces.
        changeBase();
        await renew();
        expect((await stock())[1]?.stockQuantity).toBe(3);
        expect(writes()).toEqual([]);
      });

      it('takes the count of Base once, on a person’s word', async () => {
        await master('vibni').expect(200);
        await writeOff().expect(200);
        reported(9);
        await renew();
        await fails(choose({ use: 'base', vibni: 11, base: 9 }), 409, 'STOCK_CHANGED');
        // It would be taken over silently at the next renewal.
        await fails(master('base'), 409, 'BASE_STOCK_DIFFERENCES');
        expect((await screen()).master).toBe('vibni');
        const body = { use: 'base', vibni: 11, base: 8 };
        const both = await Promise.all([choose(body), choose(body)]);
        expect(both.map((r) => r.status)).toEqual([200, 200]);
        shape('BaseStock', both[0]!.body);
        expect(await count()).toBe(8);
        expect(
          await ctx.prisma.stockMovement.findMany({
            where: { productId, kind: 'correction', change: -3 },
            select: { quantityAfter: true, createdByUserId: true },
          }),
        ).toEqual([{ quantityAfter: 8, createdByUserId: owner.userId }]);
        await renew();
        expect(await count()).toBe(8);
        expect((await screen()).differences).toEqual([]);
        await master('base').expect(200);
      });

      it('queues the salon’s count for Base once and sends it as one absolute number', async () => {
        await master('vibni').expect(200);
        reported(9);
        await renew();
        const body = { use: 'vibni', vibni: 12, base: 9 };
        await Promise.all([choose(body).expect(200), choose(body).expect(200)]);
        expect(await count()).toBe(12);
        expect(await screen()).toMatchObject({
          waiting: 1,
          queue: [{ kind: 'correction', change: 3, status: 'waiting' }],
          differences: [],
        });
        await renew();
        expect((await screen()).differences).toEqual([]);
        expect(writes()).toEqual([]);
        enableWrites();
        await writeOff().expect(200);
        await renew();
        expect(writes()).toEqual([{ inventory_id: 307, products: { '9001': { bl_201: 11 } } }]);
        expect(await screen()).toMatchObject({
          sending: true,
          waiting: 0,
          queue: [
            { change: -1, status: 'sent', attempts: 1 },
            { change: 3, status: 'sent', attempts: 1 },
          ],
        });
        reported(11);
        await renew();
        expect(await count()).toBe(11);
        expect(writes()).toHaveLength(1);
      });

      it.each(['base', 'vibni'] as const)('lets a person settle a lost reply (%s)', async (use) => {
        enableWrites();
        await writeOff().expect(200);
        duringBaseReply(method, async () => {
          throw new Error('lost reply');
        });
        await renew();
        reported(8);
        await renew();
        expect(await screen()).toMatchObject({
          waiting: 1,
          differences: [{ vibni: 11, base: 8 }],
        });
        await choose({ use, vibni: 11, base: 8 }).expect(200);
        await renew();
        expect(await count()).toBe(use === 'base' ? 8 : 11);
        expect(writes()).toHaveLength(use === 'base' ? 1 : 2);
        if (use === 'vibni')
          expect(writes().at(-1)).toEqual({
            inventory_id: 307,
            products: { '9001': { bl_201: 11 } },
          });
        expect(await screen()).toMatchObject({ waiting: 0, differences: [] });
      });

      it('settles a sale written for the account before, and forgets its differences', async () => {
        await master('vibni').expect(200);
        reported(9);
        await renew();
        expect((await screen()).differences).toHaveLength(1);
        await writeOff().expect(200);
        await connect(OTHER_TOKEN);
        expect((await screen()).differences).toEqual([]);
        reported(5);
        await renew();
        // Whether the old account counted the write-off nobody knows.
        expect((await screen()).differences).toMatchObject([{ vibni: 11, base: 5 }]);
        await choose({ use: 'base', vibni: 11, base: 5 }).expect(200);
        await master('base').expect(200);
        reported(4);
        await renew();
        expect(await count()).toBe(4);
      });

      it('shows a count that differs from a product corrected by hand', async () => {
        await ctx
          .http()
          .patch(`${salon()}/products/${productId}`)
          .set(owner.auth)
          .send({ stockQuantity: 10, expectedStockQuantity: 12, baseStockMode: 'manual' })
          .expect(200);
        reported(7);
        await renew();
        expect(await count()).toBe(10);
        // −2 by hand is not in Base yet.
        expect((await screen()).differences).toMatchObject([{ vibni: 10, base: 5 }]);
      });

      it('is for the owner and the manager of this salon', async () => {
        const body = { use: 'base', vibni: 1, base: 1 };
        await choose(body).expect(200);
        const manager = await addManager();
        await screen(manager);
        await master('vibni', manager).expect(200);
        const member = { userId: staffUser.userId, organizationId: orgId };
        const refused = async (user: SignedInUser, status: number) => {
          await ctx.http().get(`${base}/stock`).set(user.auth).expect(status);
          await master('base', user).expect(status);
          await choose(body, user).expect(status);
        };
        for (const staffAccess of ['specialist_pro', 'reception'] as const) {
          await ctx.prisma.membership.updateMany({
            where: member,
            data: { staffAccess, permissionOverrides: { manageShop: true } },
          });
          await refused(staffUser, 403);
        }
        await ctx.prisma.membership.deleteMany({ where: member });
        await refused(staffUser, 404);
        const stranger = await signUp(ctx, 'other@example.com');
        const other = await createOrgWithLocation(ctx, stranger, 'Other');
        await refused(stranger, 404);
        const otherBase = `/v1/organizations/${other.orgId}/locations/${other.locationId}/shop/integrations/base/stock`;
        await fails(ctx.http().get(otherBase).set(stranger.auth), 409, 'BASE_NOT_CONNECTED');
        await ctx
          .http()
          .post(`${otherBase}/${productId}/resolve`)
          .set(stranger.auth)
          .send(body)
          .expect(404);
        expect((await screen()).master).toBe('vibni');
      });
    });
  });

  it('refuses another salon’s location without touching its Base or stock', async () => {
    await connect();
    await configure();
    await importBoth();
    const stranger = await signUp(ctx, 'foreign@example.com');
    const salon = await createOrgWithLocation(ctx, stranger, 'Foreign');
    const url = `/v1/organizations/${salon.orgId}/locations/${locationId}/shop/integrations/base`;
    const before = await ctx.prisma.shopIntegration.findFirstOrThrow();
    calls = [];
    await fails(
      ctx
        .http()
        .post(url + '/sync')
        .set(stranger.auth),
      404,
      'NOT_FOUND',
    );
    await fails(ctx.http().delete(url).set(stranger.auth), 404, 'NOT_FOUND');
    await fails(
      ctx
        .http()
        .post(url + '/import')
        .set(stranger.auth)
        .send({ items: [{ externalId: '9001' }] }),
      404,
      'NOT_FOUND',
    );
    expect(calls).toEqual([]);
    expect(await ctx.prisma.shopIntegration.findFirstOrThrow()).toEqual(before);
    expect(await ctx.prisma.shopSyncRun.count()).toBe(1);
    expect(await stock()).toEqual([{ stockQuantity: 12 }, { stockQuantity: 3 }]);
  });

  it('keeps an echoed token out of errors, responses and the stored log', async () => {
    await connect();
    await configure();
    await importBoth();
    fakeBase.getInventoryProductsList = {
      status: 'ERROR',
      error_message: 'Rejected header ' + TOKEN,
    };
    const error = await ctx
      .http()
      .get(base + '/products')
      .set(owner.auth)
      .expect(502);
    const run = await sync().expect(200);
    const log = await ctx
      .http()
      .get(base + '/runs')
      .set(owner.auth)
      .expect(200);
    expect(run.body.errorCode).toBe('BASE_ERROR');
    for (const body of [error.body, run.body, log.body, await ctx.prisma.shopSyncRun.findMany()]) {
      expect(JSON.stringify(body)).not.toContain(TOKEN);
    }
  });

  it.each(['empty', 'partial', 'broken', 'error'])(
    'keeps stock when the list is %s',
    async (kind) => {
      await connect();
      await configure();
      await importBoth();
      const list = fakeBase.getInventoryProductsList!.products as Record<string, unknown>;
      if (kind === 'partial') delete list['9002'];
      if (kind === 'empty') fakeBase.getInventoryProductsList = { products: {} };
      if (kind === 'broken') fakeBase.getInventoryProductsList = {};
      if (kind === 'error') fakeBase.getInventoryProductsList = { status: 'ERROR' };
      const run = await sync().expect(200);
      expect(await stock()).toEqual([{ stockQuantity: 12 }, { stockQuantity: 3 }]);
      expect(run.body).toMatchObject({ missing: 0, changed: 0 });
      expect(await ctx.prisma.stockMovement.count()).toBe(2);
    },
  );

  it('does not clear the whole warehouse when even the batch lookup is empty', async () => {
    await connect();
    await configure();
    await importBoth();
    fakeBase.getInventoryProductsList = { products: {} };
    fakeBase.getInventoryProductsData = { products: {} };
    const run = await sync().expect(200);
    expect(await stock()).toEqual([{ stockQuantity: 12 }, { stockQuantity: 3 }]);
    expect(run.body).toMatchObject({ missing: 0, changed: 0, errorCode: 'BASE_ERROR' });
  });

  it('accepts an empty catalogue when the next renewal gets the same answer', async () => {
    await connect();
    await configure();
    await importBoth();
    const full = { ...fakeBase };
    const again = async () => {
      await ctx.prisma.shopIntegration.updateMany({ data: { lastSyncAt: null } });
      return (await sync().expect(200)).body;
    };
    const empty = () => {
      fakeBase.getInventoryProductsList = { products: [] };
      fakeBase.getInventoryProductsData = { products: [] };
    };
    empty();
    expect(await again()).toMatchObject({ missing: 0, errorCode: 'BASE_ERROR' });
    // A good answer in between: the count starts again.
    Object.assign(fakeBase, full);
    expect(await again()).toMatchObject({ missing: 0, errorCode: null });
    empty();
    expect(await again()).toMatchObject({ missing: 0, errorCode: 'BASE_ERROR' });
    expect(await stock()).toEqual([{ stockQuantity: 12 }, { stockQuantity: 3 }]);
    expect(await again()).toMatchObject({ missing: 2, errorCode: null });
    expect(await stock()).toEqual([{ stockQuantity: 0 }, { stockQuantity: 0 }]);
  });

  it('clears several products deleted in Base when the rest of the catalogue answers', async () => {
    await connect();
    await configure();
    await importBoth();
    const other = { id: 7777, prices: { '105': 10 }, stock: { bl_201: 1 } };
    fakeBase.getInventoryProductsList = { products: { '7777': other } };
    // Without the listed product the answer is not complete: nothing is cleared.
    fakeBase.getInventoryProductsData = { products: {} };
    const broken = await sync().expect(200);
    expect(broken.body).toMatchObject({ missing: 0, changed: 0, errorCode: 'BASE_ERROR' });
    expect(await stock()).toEqual([{ stockQuantity: 12 }, { stockQuantity: 3 }]);

    await ctx.prisma.shopIntegration.updateMany({ data: { lastSyncAt: null } });
    fakeBase.getInventoryProductsData = { products: { '7777': other } };
    const run = await sync().expect(200);
    expect(run.body).toMatchObject({ missing: 2, errorCode: null });
    expect(await stock()).toEqual([{ stockQuantity: 0 }, { stockQuantity: 0 }]);
    const asked = calls.filter(([method]) => method === 'getInventoryProductsData').at(-1)!;
    expect(asked.at(-1)).toMatchObject({ products: [9001, 9002, 7777] });
  });

  it.each(['empty', 'error'])('does not lose later products on an %s second page', async (kind) => {
    await connect();
    await configure();
    await importBoth();
    const api = ctx.app.get(BaseApi);
    const list = api.listProducts.bind(api);
    const pages = vi.spyOn(api, 'listProducts').mockImplementationOnce(async (...args) => {
      const [first] = await list(...args);
      fakeBase.getInventoryProductsList = kind === 'empty' ? { products: {} } : { status: 'ERROR' };
      return Array.from({ length: 1000 }, (_, i) => ({
        ...first!,
        id: i === 0 ? '9001' : String(i),
      }));
    });
    const run = await sync().expect(200);
    expect(pages).toHaveBeenCalledTimes(2);
    expect(run.body.errorCode).toBe(kind === 'error' ? 'BASE_ERROR' : null);
    expect(await stock()).toEqual([{ stockQuantity: 12 }, { stockQuantity: 3 }]);
    expect(await ctx.prisma.stockMovement.count()).toBe(2);
  });

  it('N93 checks membership and branch again before replaying a manager batch', async () => {
    await connect();
    await configure();
    const manager = await addManager();
    const batch = () =>
      ctx
        .http()
        .post(`${base}/import`)
        .set(manager.auth)
        .set('Idempotency-Key', 'n93-branch-batch')
        .send({ items: [{ externalId: '9001' }] });
    await batch().expect(200);
    const where = { userId_organizationId: { userId: manager.userId, organizationId: orgId } };
    await ctx.prisma.membership.update({
      where,
      data: { locations: { deleteMany: { locationId } } },
    });
    await batch().expect(404);
    await ctx.prisma.membership.delete({ where });
    await batch().expect(404);
    expect(await ctx.prisma.shopSyncRun.count()).toBe(1);
  });

  it('N93 replays a lost Base import response without a second run', async () => {
    await connect();
    await configure();
    const batch = () =>
      ctx
        .http()
        .post(`${base}/import`)
        .set(owner.auth)
        .set('Idempotency-Key', 'n93-base-batch')
        .send({ items: [{ externalId: '9001' }] });
    duringBaseReply('getInventoryProductsData', async () => {
      await fails(batch(), 409, 'REQUEST_IN_PROGRESS');
    });
    const first = await batch().expect(200);
    expect(first.body.created).toBe(1);
    expect((await batch().expect(200)).body).toEqual(first.body);
    expect(await ctx.prisma.shopSyncRun.count()).toBe(1);
  });

  it.each([false, true])('N93 renews beyond 30,000 rows with a failed page: %s', async (fail) => {
    await connect();
    await configure();
    await importBoth();
    const api = ctx.app.get(BaseApi);
    const [sample] = await api.listProducts(TOKEN, '307', 1);
    const pages = vi.spyOn(api, 'listProducts').mockImplementation(async (_, __, page) => {
      if (fail && page === 15) throw new AppException(502, 'BASE_ERROR', 'Page unavailable');
      if (page === 31) return [{ ...sample!, id: '9002', ean: null, stock: { bl_201: 8 } }];
      return Array.from({ length: 1000 }, (_, i) => ({
        ...sample!,
        id: page === 1 && i === 0 ? '9001' : String(100000 + page * 1000 + i),
        stock: { bl_201: 6 },
      }));
    });
    vi.spyOn(api, 'productsData').mockResolvedValue([]);
    const run = await sync().expect(200);
    expect(pages).toHaveBeenCalledTimes(31);
    expect(run.body).toMatchObject({
      checked: 2,
      changed: 2,
      missing: 0,
      errorCode: fail ? 'BASE_ERROR' : null,
    });
    expect(await stock()).toEqual([{ stockQuantity: 6 }, { stockQuantity: 8 }]);
  });

  it('N93 keeps unknown stock and applies confirmed rows when a page and lookup fail', async () => {
    await connect();
    await configure();
    await importBoth();
    const api = ctx.app.get(BaseApi);
    const [sample] = await api.listProducts(TOKEN, '307', 1);
    const error = new AppException(502, 'BASE_UNREACHABLE', 'Page unavailable');
    vi.spyOn(api, 'listProducts')
      .mockResolvedValueOnce(
        Array.from({ length: 1000 }, (_, i) => ({
          ...sample!,
          id: i === 0 ? '9001' : String(i),
          stock: { bl_201: 4 },
        })),
      )
      .mockRejectedValueOnce(error)
      .mockResolvedValue([]);
    const lookup = vi.spyOn(api, 'productsData').mockRejectedValue(error);
    const run = await sync().expect(200);
    expect(lookup).toHaveBeenCalledWith(TOKEN, '307', ['9002']);
    expect(run.body).toMatchObject({
      checked: 1,
      changed: 1,
      missing: 0,
      errorCode: 'BASE_UNREACHABLE',
    });
    expect(await stock()).toEqual([{ stockQuantity: 4 }, { stockQuantity: 3 }]);
  });

  it('admits only one of two simultaneous scheduled renewals', async () => {
    await connect();
    await configure();
    await importBoth();
    const service = ctx.app.get(ShopIntegrationsService);
    const now = new Date();
    expect((await Promise.all([service.syncDue(now), service.syncDue(now)])).sort()).toEqual([
      0, 1,
    ]);
    expect(await ctx.prisma.shopSyncRun.count({ where: { trigger: 'schedule' } })).toBe(1);
  });

  it('closes abandoned runs after restart and renews only once across three servers', async () => {
    await connect();
    await configure();
    await importBoth();
    const { id: integrationId } = await ctx.prisma.shopIntegration.findFirstOrThrow();
    const now = new Date();
    const startedAt = new Date(now.getTime() - 61 * 60_000);
    await ctx.prisma.shopIntegration.update({
      where: { id: integrationId },
      data: { lastSyncAt: startedAt },
    });
    const abandoned = await ctx.prisma.shopSyncRun.create({
      data: { integrationId, trigger: 'schedule', startedAt },
    });
    const recent = await ctx.prisma.shopSyncRun.create({
      data: { integrationId, trigger: 'import', startedAt: now },
    });
    const others = await Promise.all([createTestApp(), createTestApp()]);
    try {
      const ran = await Promise.all(
        [ctx, ...others].map((server) => server.app.get(ShopIntegrationsService).syncDue(now)),
      );
      expect(ran.sort()).toEqual([0, 0, 1]);
      expect(calls.filter(([method]) => method === 'getInventoryProductsList')).toHaveLength(1);
      const log = await ctx
        .http()
        .get(base + '/runs')
        .set(owner.auth)
        .expect(200);
      expect(log.body.runs).toContainEqual(
        expect.objectContaining({
          id: abandoned.id,
          finishedAt: expect.any(String),
          errorCode: expect.any(String),
        }),
      );
      expect(log.body.runs).toContainEqual(
        expect.objectContaining({ id: recent.id, finishedAt: null }),
      );
    } finally {
      await Promise.all(others.map((server) => server.app.close()));
    }
  });

  it('does not apply stock or prices from a late reply after token replacement', async () => {
    await connect();
    await configure();
    await importBoth();
    const before = await ctx.prisma.product.findMany({ orderBy: { id: 'asc' } });
    changeBoth();
    duringBaseReply('getInventoryProductsList', async () => {
      await connect(OTHER_TOKEN);
    });
    const run = await sync().expect(200);
    expect(run.body).toMatchObject({ changed: 0, errorCode: 'BASE_NOT_CONNECTED' });
    expect(await ctx.prisma.product.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
  });

  it('keeps the newer prices if an expired worker returns after its replacement', async () => {
    await connect();
    await configure();
    await importBoth();
    duringBaseReply('getInventoryProductsList', async () => {
      changeBoth();
      const later = new Date(Date.now() + 61 * 60_000);
      expect(await ctx.app.get(ShopIntegrationsService).syncDue(later)).toBe(1);
    });
    const expired = await sync().expect(200);
    expect(
      await ctx.prisma.product.findFirstOrThrow({ where: { externalRef: 'base:307:9001' } }),
    ).toMatchObject({ priceGrosze: 5900, stockQuantity: 7 });
    expect(expired.body).toMatchObject({ changed: 0, errorCode: 'INTERNAL' });
  });

  it('checks the token inside the import write even if it changed while waiting for the transaction', async () => {
    await connect();
    await configure();
    const transaction = ctx.prisma.$transaction.bind(ctx.prisma) as (...args: unknown[]) => unknown;
    vi.spyOn(ctx.prisma, '$transaction').mockImplementationOnce((async (...args: unknown[]) => {
      await connect(OTHER_TOKEN);
      return transaction(...args);
    }) as never);
    await fails(
      ctx
        .http()
        .post(base + '/import')
        .set(owner.auth)
        .send({ items: [{ externalId: '9002' }] }),
      409,
      'BASE_NOT_CONNECTED',
    );
    expect(await ctx.prisma.product.count()).toBe(0);
  });

  it('discards a late import when the token changes while fetching manufacturers', async () => {
    await connect();
    await configure();
    duringBaseReply('getInventoryManufacturers', async () => {
      await connect(OTHER_TOKEN);
    });
    await fails(
      ctx
        .http()
        .post(base + '/import')
        .set(owner.auth)
        .send({ items: [{ externalId: '9001' }] }),
      409,
      'BASE_NOT_CONNECTED',
    );
    expect(await ctx.prisma.product.count()).toBe(0);
    expect(await ctx.prisma.stockMovement.count()).toBe(0);
    expect((await ctx.prisma.shopIntegration.findFirstOrThrow()).lastImportAt).toBeNull();
  });

  it('keeps pieces sold or written off during a repeat import', async () => {
    await connect();
    await configure();
    await importBoth();
    const api = ctx.app.get(BaseApi);
    const read = api.productsData.bind(api);
    const { id } = await ctx.prisma.product.findFirstOrThrow({
      where: { externalRef: 'base:307:9001' },
    });
    vi.spyOn(api, 'productsData').mockImplementationOnce(async (...args) => {
      const products = await read(...args);
      await ctx
        .http()
        .post(base.split('/shop/')[0] + '/products/' + id + '/write-off')
        .set(owner.auth)
        .send({ quantity: 1 })
        .expect(200);
      return products;
    });
    await importBoth();
    expect(await stock()).toEqual([{ stockQuantity: 11 }, { stockQuantity: 3 }]);
    expect(await ctx.prisma.stockMovement.count({ where: { productId: id } })).toBe(2);
  });

  it('admits only one of two manual renewals even while orders are being retried', async () => {
    await connect();
    await configure();
    await importBoth();
    let otherStatus: number | undefined;
    const orders = ctx.app.get(BaseOrdersService);
    const retry = orders.retryFailed.bind(orders);
    vi.spyOn(orders, 'retryFailed').mockImplementationOnce(async (id) => {
      otherStatus = (await sync()).status;
      await retry(id);
    });
    const first = await sync();
    expect([first.status, otherStatus]).toEqual([200, 409]);
    expect(await ctx.prisma.shopSyncRun.count({ where: { trigger: 'manual' } })).toBe(1);
    expect(calls.filter(([method]) => method === 'getInventoryProductsList')).toHaveLength(1);
  });

  it.each(['sync', 'import'])(
    'discards the pending %s response after disconnect',
    async (operation) => {
      await connect();
      await configure();
      await importBoth();
      const api = ctx.app.get(BaseApi);
      const disconnect = async () => {
        await ctx.http().delete(base).set(owner.auth).expect(200);
        calls = [];
      };
      if (operation === 'sync') {
        changeBase();
        const list = api.listProducts.bind(api);
        vi.spyOn(api, 'listProducts').mockImplementationOnce(async (...args) => {
          const products = await list(...args);
          await disconnect();
          return products;
        });
      } else {
        const read = api.productsData.bind(api);
        vi.spyOn(api, 'productsData').mockImplementationOnce(async (...args) => {
          const products = await read(...args);
          await disconnect();
          return products.map((p) => ({ ...p, stock: { bl_201: 25 } }));
        });
      }
      const response =
        operation === 'sync'
          ? await sync()
          : await ctx
              .http()
              .post(base + '/import')
              .set(owner.auth)
              .send({ items: [{ externalId: '9001' }] });
      expect(await stock()).toEqual([{ stockQuantity: 12 }, { stockQuantity: 3 }]);
      expect(await ctx.prisma.shopSyncRun.count()).toBe(0);
      expect(await ctx.prisma.stockMovement.count()).toBe(2);
      expect(response.status).toBe(409);
      expectError(response.body, 'BASE_NOT_CONNECTED');
      expect(calls.map(([method]) => method)).toEqual([]);
    },
  );

  it.each([false, true])(
    'keeps Base ownership across promotion edits (manual price: %s)',
    async (manual) => {
      await connect();
      await configure();
      await importBoth();
      const { id } = await ctx.prisma.product.findFirstOrThrow({
        where: { locationId, externalRef: 'base:307:9001' },
      });
      const location = base.replace('/shop/integrations/base', '');
      const stock = location + '/shop/stock/products/' + id;
      const read = async () => (await ctx.http().get(stock).set(owner.auth).expect(200)).body;
      const promote = async (priceGrosze: number | null) => {
        const { version } = await read();
        return ctx
          .http()
          .patch(stock)
          .set(owner.auth)
          .send({ action: 'promotion', version, priceGrosze })
          .expect(200);
      };
      if (manual)
        await ctx
          .http()
          .patch(location + '/products/' + id)
          .set(owner.auth)
          .send({ priceGrosze: 6600 })
          .expect(200);
      await promote(4500);
      changeBase();
      await ctx
        .http()
        .post(base + '/sync')
        .set(owner.auth)
        .expect(200);
      expect(await read()).toMatchObject({
        priceGrosze: 4500,
        compareAtPriceGrosze: manual ? 6600 : 6999,
        stockQuantity: 7,
      });
      await promote(4200);
      await promote(null);
      expect(await read()).toMatchObject({
        priceGrosze: manual ? 6600 : 5900,
        compareAtPriceGrosze: null,
      });
      await promote(4100);
      // A full re-import is a different writer from the scheduled sync.
      await importBoth();
      expect((await read()).priceGrosze).toBe(4100);
      await promote(null);
      expect((await read()).priceGrosze).toBe(manual ? 6600 : 6999);
      const products = fakeBase.getInventoryProductsData!.products as Record<
        string,
        { prices: object }
      >;
      products['9001']!.prices = { '105': 71 };
      await importBoth();
      expect((await read()).priceGrosze).toBe(manual ? 6600 : 7100);
    },
  );

  it('"Synchronizuj teraz" renews price and stock, and the log shows every run', async () => {
    await connect();
    await configure();
    await importBoth();
    changeBase();

    const res = await ctx.http().post(`${base}/sync`).set(owner.auth).expect(200);
    shape('BaseSyncRun', res.body);
    expect(res.body).toMatchObject({
      trigger: 'manual',
      checked: 2,
      changed: 2,
      missing: 1,
      errorCode: null,
    });
    expect(res.body.finishedAt).not.toBeNull();
    expect(
      await ctx.prisma.product.findFirstOrThrow({ where: { externalRef: 'base:307:9001' } }),
    ).toMatchObject({ priceGrosze: 5900, stockQuantity: 7 });
    const oil = await ctx.prisma.product.findFirstOrThrow({
      where: { externalRef: 'base:307:9002' },
    });
    // Gone from Base: not available for clients any more, but kept with its history.
    expect(oil).toMatchObject({ stockQuantity: 0, priceGrosze: 4550, active: true });
    expect(
      await ctx.prisma.stockMovement.findFirst({
        where: { productId: oil.id, change: -3 },
        select: { note: true, createdByUserId: true },
      }),
    ).toEqual({ note: 'Base', createdByUserId: owner.userId });

    await fails(ctx.http().post(`${base}/sync`).set(owner.auth), 409, 'BASE_SYNC_TOO_SOON');

    const log = await ctx.http().get(`${base}/runs`).set(owner.auth).expect(200);
    shape('BaseSyncRuns', log.body);
    expect(log.body.runs.map((r: { trigger: string }) => r.trigger)).toEqual(['manual', 'import']);
    expect(log.body.runs[1]).toMatchObject({ checked: 2, changed: 2, missing: 0 });

    const status = await ctx.http().get(base).set(owner.auth).expect(200);
    expect(status.body).toMatchObject({ syncEveryMinutes: 60, lastErrorCode: null });
    expect(status.body.lastSyncAt).not.toBeNull();
    await fails(ctx.http().get(`${base}/runs`).set(staffUser.auth), 403, 'FORBIDDEN');
  });

  it('renews by the schedule the seller chose, and writes Base errors to the log', async () => {
    await connect();
    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ inventoryId: '307', priceGroupId: '105', warehouseId: 'bl_201', syncEveryMinutes: 7 })
      .expect(400);
    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({
        inventoryId: '307',
        priceGroupId: '105',
        warehouseId: 'bl_201',
        syncEveryMinutes: 15,
      })
      .expect(200);
    const service = ctx.app.get(ShopIntegrationsService);
    const now = new Date();
    // Nothing imported yet: nothing to renew, nothing in the log.
    expect(await service.syncDue(now)).toBe(0);
    await importBoth();
    changeBase();

    expect(await service.syncDue(now)).toBe(1);
    expect(await service.syncDue(new Date(now.getTime() + 10 * 60_000))).toBe(0);
    expect(
      await ctx.prisma.product.findFirstOrThrow({ where: { externalRef: 'base:307:9001' } }),
    ).toMatchObject({ priceGrosze: 5900, stockQuantity: 7 });
    const scheduled = await ctx.prisma.shopSyncRun.findFirstOrThrow({
      where: { trigger: 'schedule' },
    });
    expect(scheduled).toMatchObject({ checked: 2, changed: 2, missing: 1, errorCode: null });

    // The seller removed the token in Base: the renewal fails and says so in the log.
    calls = [];
    const later = new Date(now.getTime() + 16 * 60_000);
    vi.mocked(fetch).mockImplementation(
      async () => new Response(JSON.stringify({ status: 'ERROR', error_code: 'ERROR_BAD_TOKEN' })),
    );
    expect(await service.syncDue(later)).toBe(1);
    const failed = await ctx.prisma.shopSyncRun.findFirstOrThrow({
      where: { trigger: 'schedule', errorCode: { not: null } },
    });
    expect(failed).toMatchObject({ errorCode: 'BASE_TOKEN_INVALID', changed: 0 });
    expect(failed.finishedAt).not.toBeNull();
    const status = await ctx.http().get(base).set(owner.auth).expect(200);
    expect(status.body.lastErrorCode).toBe('BASE_TOKEN_INVALID');
    // Prices stay as they were.
    expect(
      await ctx.prisma.product.findFirstOrThrow({ where: { externalRef: 'base:307:9001' } }),
    ).toMatchObject({ priceGrosze: 5900, stockQuantity: 7 });
  });

  /** The pomade, first in the renewal, is saved in another currency than the salon's. */
  const foreignPomade = async () => {
    const { id } = await ctx.prisma.product.findFirstOrThrow({
      where: { externalRef: 'base:307:9001' },
    });
    return ctx.prisma.product.update({ where: { id }, data: { currency: 'EUR' } });
  };
  const changeBoth = () => {
    const list = fakeBase.getInventoryProductsList!.products as Record<
      string,
      { prices: object; stock: object }
    >;
    Object.assign(list['9001']!, { prices: { '105': 59 }, stock: { bl_201: 7 } });
    Object.assign(list['9002']!, { prices: { '105': 40 }, stock: { bl_201: 9 } });
  };

  it('skips a product saved for another currency, renews the rest and says so', async () => {
    await connect();
    await configure();
    await importBoth();
    const foreign = await foreignPomade();
    changeBoth();

    const res = await ctx.http().post(`${base}/sync`).set(owner.auth).expect(200);
    shape('BaseSyncRun', res.body);
    expect(res.body).toMatchObject({
      checked: 2,
      changed: 1,
      missing: 0,
      errorCode: 'OTHER_MARKET',
      errorMessage:
        'Skipped 1 product(s) saved for another country or currency: Reuzel Pink Pomade 113 g',
    });
    const oil = { where: { externalRef: 'base:307:9002' } };
    expect(await ctx.prisma.product.findFirstOrThrow(oil)).toMatchObject({
      priceGrosze: 4000,
      stockQuantity: 9,
    });
    // Nothing of the skipped one is written, not even a stock movement.
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: foreign.id } })).toEqual(
      foreign,
    );
    expect(await ctx.prisma.stockMovement.count({ where: { productId: foreign.id } })).toBe(1);
    const status = await ctx.http().get(base).set(owner.auth).expect(200);
    expect(status.body.lastErrorCode).toBe('OTHER_MARKET');

    // The next renewal changes nothing more and still names the skipped product.
    const service = ctx.app.get(ShopIntegrationsService);
    const moves = await ctx.prisma.stockMovement.count();
    expect(await service.syncDue(new Date(Date.now() + 61 * 60_000))).toBe(1);
    const again = { where: { trigger: 'schedule' as const } };
    expect(await ctx.prisma.shopSyncRun.findFirstOrThrow(again)).toMatchObject({
      checked: 2,
      changed: 0,
      errorCode: 'OTHER_MARKET',
    });
    expect(await ctx.prisma.stockMovement.count()).toBe(moves);

    // Once the product is right again, so is the status.
    await ctx.prisma.product.update({ where: { id: foreign.id }, data: { currency: 'PLN' } });
    expect(await service.syncDue(new Date(Date.now() + 122 * 60_000))).toBe(1);
    expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject(
      { priceGrosze: 5900, stockQuantity: 7 },
    );
    expect((await ctx.http().get(base).set(owner.auth).expect(200)).body.lastErrorCode).toBeNull();
  });

  it.each(['BASE_UNREACHABLE', 'BASE_TOKEN_INVALID', 'INTERNAL', 'MARKET_UNAVAILABLE'])(
    'still stops the renewal and reports %s, not a skipped product',
    async (code) => {
      await connect();
      await configure();
      await importBoth();
      await foreignPomade();
      changeBoth();
      const answer = vi.mocked(fetch).getMockImplementation()!;
      if (code === 'BASE_UNREACHABLE' || code === 'BASE_TOKEN_INVALID')
        vi.mocked(fetch).mockImplementation(async (input, init) => {
          if (!String(init?.body).includes('getInventoryProductsList')) return answer(input, init);
          if (code === 'BASE_UNREACHABLE') throw new TypeError('fetch failed');
          return new Response(JSON.stringify({ status: 'ERROR', error_code: 'ERROR_BAD_TOKEN' }));
        });
      if (code === 'MARKET_UNAVAILABLE')
        await ctx.prisma.location.update({ where: { id: locationId }, data: { currency: 'EUR' } });
      if (code === 'INTERNAL') {
        // The database gives way after the first product was already skipped.
        const real = ctx.prisma.$transaction.bind(ctx.prisma) as (...a: unknown[]) => unknown;
        let writes = 0;
        vi.spyOn(ctx.prisma, '$transaction').mockImplementation(((...args: unknown[]) => {
          if (typeof args[0] === 'function' && (writes += 1) === 2)
            return Promise.reject(new Error('connection lost'));
          return real(...args);
        }) as never);
      }
      const res = await ctx.http().post(`${base}/sync`).set(owner.auth).expect(200);
      expect(res.body).toMatchObject({ changed: 0, errorCode: code });
      expect(
        await ctx.prisma.product.findFirstOrThrow({ where: { externalRef: 'base:307:9002' } }),
      ).toMatchObject({ priceGrosze: 4550, stockQuantity: 3 });
    },
  );
});

/** The smallest PNG: 1×1 pixel. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);

describe('Pictures of imported products (task Q4)', () => {
  it('E063 skips a broken picture even if its signature matches', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(new Uint8Array(PNG.subarray(0, 12))));
    expect(await fetchProductImage('https://example.com/broken.png')).toBeNull();
  });

  it('E063 stops waiting for a stalled picture lookup at the fetch deadline', async () => {
    const controller = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    vi.mocked(dns.promises.lookup).mockImplementationOnce(() => new Promise(() => {}));
    const pending = fetchProductImage('https://example.com/stalled.png');
    controller.abort();
    expect(
      await Promise.race([
        pending,
        new Promise((resolve) => setImmediate(() => resolve('stalled'))),
      ]),
    ).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('E063 stops waiting when the photo server stays silent', async () => {
    const controller = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    vi.mocked(fetch).mockImplementationOnce(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('timeout')), {
            once: true,
          });
          controller.abort();
        }),
    );
    expect(await fetchProductImage('https://example.com/silent.png')).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('E063 skips local files and oversized responses', async () => {
    expect(await fetchProductImage('file:///picture.jpg')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(new Uint8Array(PNG), {
        headers: { 'content-length': String(50 * 1024 * 1024) },
      }),
    );
    expect(await fetchProductImage('https://example.com/large.png')).toBeNull();
  });

  it('knows which addresses are on the public internet', () => {
    expect(isPublicAddress('93.184.215.14')).toBe(true);
    expect(isPublicAddress('2606:2800:21f:cb07:6820:80da:af6b:8b2c')).toBe(true);
    for (const inside of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.10',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      'not-an-ip',
    ]) {
      expect(isPublicAddress(inside), inside).toBe(false);
    }
  });

  it('gives a card without a photo the first picture from Base, once, and only a safe one', async () => {
    await connect();
    await configure();
    const fetched: string[] = [];
    const baseFetch = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith('https://api.baselinker.com/')) return baseFetch!(input, init);
      fetched.push(url);
      if (url === 'https://example.com/pomade.jpg') {
        return new Response(null, { status: 302, headers: { Location: '/img/pomade.png' } });
      }
      if (url === 'https://example.com/img/pomade.png') {
        return new Response(new Uint8Array(PNG), { headers: { 'Content-Type': 'image/png' } });
      }
      if (url === 'https://example.com/oil.jpg') {
        // A web page where a picture should be is not kept.
        return new Response('<html></html>', { headers: { 'Content-Type': 'image/jpeg' } });
      }
      return new Response('nope', { status: 404 });
    });
    const data = fakeBase.getInventoryProductsData as {
      products: Record<string, Record<string, unknown>>;
    };
    data.products['9002']!.images = { '0': 'https://example.com/oil.jpg' };
    // A product whose picture points inside a private network: never asked for.
    data.products['9004'] = {
      ean: '5900000000015',
      text_fields: { name: 'Szczotka' },
      prices: { '105': 20 },
      stock: { bl_201: 1 },
      images: { '0': 'http://intranet.example/admin.png', '1': 'https://example.com/x.png' },
    };

    const res = await ctx
      .http()
      .post(`${base}/import`)
      .set(owner.auth)
      .send({ items: [{ externalId: '9001' }, { externalId: '9002' }, { externalId: '9004' }] })
      .expect(200);
    shape('BaseImportResult', res.body);
    expect(res.body).toMatchObject({ created: 3, photosAdded: 1 });
    expect(fetched.sort()).toEqual([
      'https://example.com/img/pomade.png',
      'https://example.com/oil.jpg',
      'https://example.com/pomade.jpg',
    ]);

    const cards = await ctx.prisma.catalogProduct.findMany({
      include: { photo: { select: { id: true, contentType: true, locationId: true } } },
      orderBy: { name: 'asc' },
    });
    expect(cards.map((c) => [c.name, c.photo?.contentType ?? null])).toEqual([
      ['Olejek do brody', null],
      ['Reuzel Pink Pomade 113 g', 'image/png'],
      ['Szczotka', null],
    ]);
    const pomade = cards.find((c) => c.photo)!;
    expect(pomade.photo!.locationId).toBe(locationId);
    const picture = await ctx
      .http()
      .get(`/v1/public/photos/${pomade.photo!.id}`)
      .buffer(true)
      .expect(200);
    expect(Buffer.compare(picture.body as Buffer, PNG)).toBe(0);

    // The next import does not fetch a picture the card already has.
    fetched.length = 0;
    const again = await ctx
      .http()
      .post(`${base}/import`)
      .set(owner.auth)
      .send({ items: [{ externalId: '9001' }] })
      .expect(200);
    expect(again.body).toMatchObject({ updated: 1, photosAdded: 0 });
    expect(fetched).toEqual([]);
  });
});

it('E063 checks a second seller and duplicate selections', async () => {
  await connect();
  await configure();
  const item = { externalId: '9001' };
  const run = () =>
    ctx
      .http()
      .post(base + '/import')
      .set(owner.auth)
      .send({ items: [item] })
      .expect(200);
  await ctx
    .http()
    .post(base + '/import')
    .set(owner.auth)
    .send({ items: [item, item] })
    .expect(400);
  expect(await ctx.prisma.product.count()).toBe(0);
  await run();
  const original = await ctx.prisma.product.findFirstOrThrow({ where: { locationId } });
  owner = await signUp(ctx, 'second@example.com');
  const second = await createOrgWithLocation(ctx, owner, 'Second');
  base =
    '/v1/organizations/' +
    second.orgId +
    '/locations/' +
    second.locationId +
    '/shop/integrations/base';
  await connect(OTHER_TOKEN);
  await configure();
  expect((await run()).body).toMatchObject({ created: 1, cardsMatched: 1 });
  expect(await ctx.prisma.product.findUnique({ where: { id: original.id } })).toEqual(original);
  expect(
    await ctx.prisma.product.count({
      where: { locationId: second.locationId, catalogProductId: original.catalogProductId },
    }),
  ).toBe(1);
});
