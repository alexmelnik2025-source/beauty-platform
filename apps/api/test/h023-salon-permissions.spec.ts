import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
const date = addDays(localToday(Date.now(), 'Europe/Warsaw'), -1);
const period = { from: date, to: date };
const product = { name: 'Oil', priceGrosze: 2500, purchasePriceGrosze: 900, stockQuantity: 5 };
const movement = { date, kind: 'in', note: 'Change', amountGrosze: 100 };

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

function salonApi(base: string, { auth }: SignedInUser) {
  const api = ctx.http();
  return {
    get: (path: string) => api.get(base + path).set(auth),
    post: (path: string, data: object) =>
      api
        .post(base + path)
        .set(auth)
        .send(data),
    put: (path: string, data: object) =>
      api
        .put(base + path)
        .set(auth)
        .send(data),
    patch: (path: string, data: object) =>
      api
        .patch(base + path)
        .set(auth)
        .send(data),
    remove: (path: string) => api.delete(base + path).set(auth),
  };
}

// A Pro gets one right at a time: an unrelated switch must not open another section.
const roles = [
  'owner',
  'manager',
  'manageShop',
  'viewReports',
  'viewOwnEarnings',
  'manageSettings',
  'none',
  'specialist',
] as const;

describe.each(roles)('H023: %s', (role) => {
  const ownerOnly = role === 'owner';
  const management = ownerOnly || role === 'manager';
  const shop = management || role === 'manageShop';
  const reports = management || role === 'viewReports';
  const earnings = management || role === 'viewOwnEarnings';
  const settings = management || role === 'manageSettings';
  let actor: SignedInUser;
  let api: ReturnType<typeof salonApi>, asOwner: ReturnType<typeof salonApi>;
  let org: string, locationId: string, staffId: string, colleagueId: string;

  beforeAll(async () => {
    await resetState(ctx);
    const owner = await signUp(ctx, 'owner@example.com');
    const salon = await createOrgWithLocation(ctx, owner, 'Salon');
    locationId = salon.locationId;
    org = '/v1/organizations/' + salon.orgId;
    const base = org + '/locations/' + locationId;
    actor = ownerOnly ? owner : await signUp(ctx, 'member@example.com');
    api = salonApi(base, actor);
    asOwner = salonApi(base, owner);
    if (!ownerOnly) {
      const member = await ctx.prisma.membership.create({
        data: {
          organizationId: salon.orgId,
          userId: actor.userId,
          role: management ? 'manager' : 'staff',
          locations: { create: { locationId } },
        },
      });
      if (!management && role !== 'specialist') {
        await ctx
          .http()
          .put(org + '/members/' + member.id + '/permissions')
          .set(owner.auth)
          .send({
            version: member.version,
            staffCategoryId: null,
            access: 'specialist_pro',
            overrides: role === 'none' ? {} : { [role]: true },
          })
          .expect(200);
      }
    }
    const me = await ctx
      .http()
      .get(org + '/permissions')
      .set(actor.auth)
      .expect(200);
    expect(me.body.me.permissions).toMatchObject({
      manageShop: shop,
      viewReports: reports,
      viewOwnEarnings: earnings,
      manageSettings: settings,
    });

    // Two paid visits distinguish the personal report from an empty or salon-wide one.
    const service = await ctx.prisma.service.create({
      data: { locationId, name: 'Cut', priceGrosze: 8000, durationMinutes: 30 },
    });
    async function paidVisit(displayName: string, userId?: string) {
      const staff = await ctx.prisma.staffMember.create({
        data: { locationId, displayName, userId },
      });
      const startAt = new Date(zonedToInstant(date, 600, 'Europe/Warsaw'));
      const endAt = new Date(+startAt + 30 * 60_000);
      await ctx.prisma.appointment.create({
        data: {
          locationId,
          staffId: staff.id,
          serviceId: service.id,
          source: 'manual',
          status: 'completed',
          startAt,
          endAt,
          blockedUntil: endAt,
          durationMinutes: 30,
          bufferMinutes: 0,
          priceGrosze: 8000,
          paidAt: endAt,
          paymentMethod: 'cash',
        },
      });
      return staff.id;
    }
    staffId = await paidVisit('Kasia', actor.userId);
    colleagueId = await paidVisit('Ola');
  });

  const addProduct = async (): Promise<string> =>
    (await asOwner.post('/products', product).expect(201)).body.id;

  it('shows sale prices to everyone and reserves purchase costs and edits for the shop', async () => {
    const id = await addProduct();
    const list = await api.get('/products').expect(200);
    expect(list.body.products).toContainEqual(
      expect.objectContaining({
        id,
        priceGrosze: 2500,
        purchasePriceGrosze: shop ? 900 : null,
      }),
    );
    expect(Object.hasOwn(list.body, 'productVatPercent')).toBe(shop);
    await api.get('/shop/catalog').expect(200);
    await api.get('/shop/catalog/form').expect(shop ? 200 : 403);
    await api.post('/shop/catalog', { name: 'Comb' }).expect(shop ? 201 : 403);
    await api.post('/products', { ...product, name: 'Gel' }).expect(shop ? 201 : 403);
    await api.patch('/products/' + id, { priceGrosze: 2800 }).expect(shop ? 200 : 403);
    await api.remove('/products/' + id).expect(shop ? 204 : 403);
    if (!shop)
      expect(await ctx.prisma.product.findUniqueOrThrow({ where: { id } })).toMatchObject(product);
  });

  it('checks stock history, export, deliveries, counts, write-offs and shop stock', async () => {
    const productId = await addProduct();
    const path = '/products/' + productId;
    const stock = '/shop/stock/products/' + productId;
    const status = shop ? 200 : 403;
    await api.get('/products/export.csv').expect(status);
    await api.get(path + '/stock-history').expect(status);
    await api.post(path + '/restock', { quantity: 2 }).expect(status);
    await api.post('/products/delivery', { items: [{ productId, quantity: 3 }] }).expect(status);
    await api.post(path + '/write-off', { quantity: 1 }).expect(status);
    await api.post('/products/stocktake', { counts: [{ productId, quantity: 7 }] }).expect(status);
    await api.get(stock).expect(status);
    const { body } = await asOwner.get(stock).expect(200);
    expect(body.stockQuantity).toBe(shop ? 7 : 5);
    await api
      .patch(stock, { version: body.version, action: 'promotion', priceGrosze: 2200 })
      .expect(status);
    const after = await asOwner.get(stock).expect(200);
    expect(after.body.priceGrosze).toBe(shop ? 2200 : 2500);
  });

  it('separates salon reports and exports from personal earnings', async () => {
    const periodAccess = reports || earnings;
    const report = await api
      .get('/reports')
      .query(period)
      .expect(periodAccess ? 200 : 403);
    if (periodAccess) {
      expect(report.body.staff.map((s: { id: string }) => s.id).sort()).toEqual(
        reports ? [staffId, colleagueId].sort() : [staffId],
      );
    }
    for (const [path, allowed] of [
      ['visits-csv', periodAccess],
      ['products-csv', periodAccess],
      ['payout-csv', reports],
      ['stock-history-csv', reports],
      ['till-csv', reports],
    ] as const) {
      const res = await api.get('/reports/' + path).query(period);
      expect(res.status, path).toBe(allowed ? 200 : 403);
      if (allowed) expect(res.type).toBe('text/csv');
    }
    for (const [path, allowed] of [
      ['day-summary', earnings],
      ['day-report', earnings],
      ['settlement', earnings],
      ['day-net', ownerOnly],
      ['till-close', reports],
    ] as const) {
      const res = await api.get('/reports/' + path).query({ date });
      expect(res.status, path).toBe(allowed ? 200 : 403);
      if (allowed && ['day-summary', 'day-report', 'settlement'].includes(path)) {
        expect(res.body.scope, path).toBe(management ? 'location' : 'own');
        expect(res.body.staff.map((s: { id: string }) => s.id).sort(), path).toEqual(
          management ? [staffId, colleagueId].sort() : [staffId],
        );
      }
    }
    await api.get('/reports/vat-settings').expect(ownerOnly ? 200 : 403);
    await api.put('/reports/vat-settings', { vatPayer: false }).expect(ownerOnly ? 200 : 403);
  });

  it('lets active specialists sell, but only management can assign the commission', async () => {
    const productId = await addProduct();
    const items = [{ productId, quantity: 1, unitPriceGrosze: 2500, available: 5 }];
    const counter = await api.get('/counter-sales/products').expect(200);
    const item = counter.body.products.find((p: { id: string }) => p.id === productId);
    expect(item).toMatchObject({ priceGrosze: 2500, available: 5 });
    expect(item).not.toHaveProperty('purchasePriceGrosze');
    const sale = (extra: object, key: string) =>
      api
        .post('/counter-sales', { items, paymentMethod: 'card', ...extra })
        .set('Idempotency-Key', key);
    const assigned = await sale({ saleStaffId: colleagueId }, 'h023-assigned').expect(
      management ? 201 : 403,
    );
    const result = management ? assigned : await sale({}, 'h023-own').expect(201);
    expect(result.body.sellerName).toBe(management ? 'Ola' : null);
    await api.post('/counter-sales/' + result.body.id + '/cancel', {}).expect(200);
    expect(
      (await ctx.prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity,
    ).toBe(5);
  });

  it('only lets management change the till, even with report access', async () => {
    const path = '/reports/till-movements';
    const initial = await asOwner
      .post(path, movement)
      .set('Idempotency-Key', 'first-move')
      .expect(201);
    await api.remove(path + '/' + initial.body.movements[0].id).expect(management ? 200 : 403);
    await api
      .post(path, { ...movement, amountGrosze: 200 })
      .set('Idempotency-Key', 'second-move')
      .expect(management ? 201 : 403);
    await api
      .put('/reports/till-close', { date, countedCashGrosze: 16200 })
      .expect(management ? 200 : 403);
    await api
      .get('/reports/till-history')
      .query({ date })
      .expect(management ? 200 : 403);
    const till = await asOwner.get('/reports/till-close').query({ date }).expect(200);
    expect(till.body.movements).toMatchObject([{ amountGrosze: management ? 200 : 100 }]);
    expect(till.body.close).toEqual(
      management ? expect.objectContaining({ countedCashGrosze: 16200 }) : null,
    );
  });

  it('distinguishes team commissions, personal rates and owner-only changes', async () => {
    const path = '/reports/commissions';
    const team = await api.get(path).expect(reports ? 200 : 403);
    if (reports) expect(team.body.staff).toHaveLength(2);
    const rates = await api.get('/reports/rate-steps').expect(earnings ? 200 : 403);
    if (earnings && !management) expect(rates.body.staff).toMatchObject([{ staffId }]);
    const status = ownerOnly ? 200 : 403;
    await api
      .patch(path, {
        rule: { commissionPercent: 35 },
        staff: [staffId, colleagueId].map((id) => ({
          staffId: id,
          before: { commissionPercent: null },
        })),
      })
      .expect(status);
    await api.put(path + '/' + staffId, { commissionPercent: 40 }).expect(status);
    await api.patch(path + '/' + staffId, { productCommissionPercent: 10 }).expect(status);
    const saved = await asOwner.get(path).expect(200);
    expect(saved.body.staff).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          staffId,
          commissionPercent: ownerOnly ? 40 : null,
          productCommissionPercent: ownerOnly ? 10 : 0,
        }),
        expect.objectContaining({ staffId: colleagueId, commissionPercent: ownerOnly ? 35 : null }),
      ]),
    );
  });

  it('separates salon settings, settlement rules and company details', async () => {
    const status = settings ? 200 : 403;
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { bookingTerms: 'Draft' },
    });
    const details = await api.get('').expect(200);
    expect(details.body.bookingTerms).toBe(settings ? 'Draft' : null);
    await api.get('/legal-templates').expect(status);
    await api.post('/notification-preview', { kind: 'days' }).expect(status);
    await api.get('/cancellation-guard').expect(status);
    await api
      .put('/cancellation-guard', {
        version: 0,
        enabled: true,
        maxChanges: 3,
        windowHours: 720,
        lateCancelMinutes: null,
        maxNoShows: null,
        action: 'phone_only',
      })
      .expect(status);
    await api.get('/staff-alert-settings').expect(status);
    await api.put('/staff-alert-settings', { version: 0, morningSummary: false }).expect(status);
    await api.patch('', { version: 1, name: 'New salon' }).expect(status);
    await api
      .patch('', { version: settings ? 2 : 1, settlementMode: 'reminder' })
      .expect(management ? 200 : 403);
    await ctx
      .http()
      .patch(org)
      .set(actor.auth)
      .send({ name: 'New company' })
      .expect(ownerOnly ? 200 : 403);
    expect(
      await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } }),
    ).toMatchObject({
      name: settings ? 'New salon' : 'Salon Centrum',
      settlementMode: management ? 'reminder' : 'managers',
    });
  });
});

it('H023: even an owner cannot read or change another salon', async () => {
  await resetState(ctx);
  const owner = await signUp(ctx, 'owner@example.com');
  const other = await signUp(ctx, 'other@example.com');
  const own = await createOrgWithLocation(ctx, owner, 'Own');
  const { orgId, locationId } = await createOrgWithLocation(ctx, other, 'Other');
  const base = '/v1/organizations/' + orgId + '/locations/' + locationId;
  const { body } = await ctx
    .http()
    .post(base + '/products')
    .set(other.auth)
    .send(product)
    .expect(201);
  const staff = await ctx.prisma.staffMember.create({ data: { locationId, displayName: 'Anna' } });
  const state = async () => ({
    salon: await ctx.prisma.location.findUniqueOrThrow({ where: { id: locationId } }),
    products: await ctx.prisma.product.findMany({ where: { locationId } }),
    stock: await ctx.prisma.stockMovement.count({ where: { productId: body.id } }),
    till: await ctx.prisma.tillMovement.count({ where: { locationId } }),
    team: await ctx.prisma.staffMember.findMany({ where: { locationId } }),
    audit: await ctx.prisma.auditLog.count({ where: { organizationId: orgId } }),
  });
  const before = await state();
  // Both the other organization and its location under our own organization are out of scope.
  for (const url of [base, '/v1/organizations/' + own.orgId + '/locations/' + locationId]) {
    const api = salonApi(url, owner);
    await api.get('/products').expect(404);
    await api.patch('/products/' + body.id, { priceGrosze: 100 }).expect(404);
    await api.post('/products/' + body.id + '/restock', { quantity: 1 }).expect(404);
    await api.get('/reports').query(period).expect(404);
    await api.get('/reports/till-history').query({ date }).expect(404);
    await api
      .post('/reports/till-movements', movement)
      .set('Idempotency-Key', 'other-move')
      .expect(404);
    await api.put('/reports/commissions/' + staff.id, { commissionPercent: 50 }).expect(404);
    await api.patch('', { version: 1, name: 'Changed' }).expect(404);
  }
  expect(await state()).toEqual(before);
});
