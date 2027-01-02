import { dossier } from './cosmetics-fixture';
import { reconcileLot } from '../src/shop/stock-lots';
import { submission } from './seller-fixture';
import { sampleImage } from './profile-image';
import sharp from 'sharp';
import { RequestMethod } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Tenant isolation: a user of organization A calls EVERY organization-scoped
 * endpoint with ids that belong to organization B — B's organization, B's
 * location inside A's organization path, and B's services/staff/time off inside
 * A's own location. Routes are discovered automatically, so a new endpoint is
 * covered without anyone remembering to add it here.
 */

interface Route {
  method: string;
  path: string;
}

type Ids = Record<
  | 'orgId'
  | 'sellerId'
  | 'complianceId'
  | 'lotId'
  | 'locationId'
  | 'serviceId'
  | 'staffId'
  | 'timeOffId'
  | 'date'
  | 'appointmentId'
  | 'customerId'
  | 'categoryId'
  | 'membershipId'
  | 'blockId'
  | 'seriesId'
  | 'serviceCategoryId'
  | 'invitationId'
  | 'photoId'
  | 'workId'
  | 'drinkId'
  | 'rewardId'
  | 'promoId'
  | 'couponId'
  | 'entryId'
  | 'reviewId'
  | 'movementId'
  | 'productId'
  | 'marketOfferId'
  | 'saleId'
  | 'voucherId'
  | 'useId'
  | 'code'
  | 'cardId'
  | 'feedId'
  | 'orderId'
  | 'returnId'
  | 'slot'
  | 'reservationId'
  | 'stopId',
  string
>;

/** A tiny file with PNG's first bytes: enough to pass the photo type check. */
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('png'),
]);

const REWARD = { name: 'Hacked', kind: 'discount_percent', discountPercent: 100, cost: 1 };

/** Monday 11.01.2027 09:00 in Warsaw. */
const APPOINTMENT_START = '2027-01-11T08:00:00.000Z';

// Nest's own metadata keys (PATH_METADATA / METHOD_METADATA).
const PATH = 'path';
const METHOD = 'method';
const DATE = '2027-01-04';

function discoverRoutes(ctx: TestContext): Route[] {
  const routes: Route[] = [];
  for (const wrapper of ctx.app.get(DiscoveryService).getControllers()) {
    const controller = wrapper.metatype as (new (...args: never[]) => unknown) | undefined;
    if (!controller) continue;
    const base = String(Reflect.getMetadata(PATH, controller) ?? '');
    const proto = controller.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const handler = proto[name];
      if (typeof handler !== 'function' || name === 'constructor') continue;
      const method = Reflect.getMetadata(METHOD, handler) as RequestMethod | undefined;
      const sub = Reflect.getMetadata(PATH, handler) as string | undefined;
      if (method === undefined || sub === undefined) continue;
      const path = ['/v1', base, sub]
        .map((p) => p.replace(/^\/+|\/+$/g, ''))
        .filter(Boolean)
        .join('/');
      routes.push({ method: RequestMethod[method].toLowerCase(), path: `/${path}` });
    }
  }
  return routes;
}

/**
 * A body that passes validation, so the request reaches the access check
 * (an invalid body would be rejected with 400 first and prove nothing).
 */
function validBody(route: Route): object {
  const p = route.path;
  if (p.endsWith('/offers/:productId/compliance'))
    return { country: 'PL', lotId: currentIds?.lotId, version: 1, dossier };
  if (p.endsWith('/sellers/:sellerId/profile')) return submission;
  if (p.endsWith('/sellers')) return { name: 'Shop', locationIds: [currentIds?.locationId] };
  if (p.endsWith('/shop/orders/:orderId/status')) return { status: 'accepted' };
  if (p.endsWith('/returns/:returnId/status')) return { status: 'accepted' };
  if (p.endsWith('/result-photos')) return PNG;
  if (p.endsWith('/photos/order')) return { ids: [currentIds?.photoId] };
  if (
    p.endsWith('/photos/services/:serviceId') ||
    p.endsWith('/photos/portfolio/:staffId') ||
    p.endsWith('/photos/drinks/:drinkId')
  )
    return drinkPhoto;
  if (p.endsWith('/invib/photo') || p.endsWith('/invib/before')) return PNG;
  if (p.endsWith('/locations/:locationId/reports'))
    return { reviewId: currentIds?.reviewId, reason: 'spam' };
  if (p.endsWith('/invib/ask')) return { style: 'bob' };
  if (p.endsWith('/works/:workId/approve')) return {};
  if (p.endsWith('/invib/settings')) return { review: true };
  if (p.endsWith('/photos') || p.endsWith('/staff/:staffId/photo')) return PNG;
  if (p.endsWith('/shop/catalog/:cardId/photo')) return PNG;
  if (p.endsWith('/invitations')) {
    return { email: 'hacker@example.com', role: 'staff', locationIds: [currentIds?.locationId] };
  }
  if (p.endsWith('/members/:membershipId/permissions')) {
    return { version: 1, staffCategoryId: null, overrides: { viewClientContacts: true } };
  }
  if (p.endsWith('/service-categories/order')) {
    return { categoryIds: [currentIds?.serviceCategoryId] };
  }
  if (p.endsWith('/service-categories/:serviceCategoryId')) return { version: 1, name: 'Hacked' };
  if (p.endsWith('/service-categories')) return { name: 'Hacked' };
  if (p.endsWith('/customers/:customerId/anonymize')) return { version: 1 };
  if (p.endsWith('/staff-prices')) return { prices: [] };
  if (p.endsWith('/customers/:customerId')) return { version: 1, name: 'Hacked' };
  if (p.endsWith('/customers')) return { name: 'Hacker', phone: '+48500000001' };
  if (p.endsWith('/time-blocks/:blockId')) return { version: 1, reason: 'Hacked' };
  if (p.endsWith('/time-blocks/series')) {
    return {
      staffId: null,
      start: '2027-01-12T10:00:00.000Z',
      end: '2027-01-12T11:00:00.000Z',
      weeks: 2,
    };
  }
  if (p.endsWith('/time-blocks')) {
    return { staffId: null, start: '2027-01-12T10:00:00.000Z', end: '2027-01-12T11:00:00.000Z' };
  }
  if (p.endsWith('/staff-categories/:categoryId')) return { version: 1, name: 'Hacked' };
  if (p.endsWith('/staff-categories')) return { name: 'Hacked' };
  if (p.endsWith('/appointments/:appointmentId/reschedule')) {
    return { version: 1, start: '2027-01-11T10:00:00.000Z', allowOutsideHours: true };
  }
  if (p.endsWith('/appointments/:appointmentId/cancel')) return { version: 1, reason: 'Hacked' };
  if (p.endsWith('/appointments/:appointmentId/status')) return { version: 1, status: 'no_show' };
  if (p.endsWith('/appointments/:appointmentId/approve')) return { version: 1 };
  if (p.endsWith('/appointments/:appointmentId/payment')) return { version: 1, paid: true };
  if (p.endsWith('/appointments/:appointmentId/tip')) return { version: 1, tipGrosze: 1000 };
  if (p.endsWith('/appointments/:appointmentId/payment-note')) return { paymentNote: 'x' };
  if (p.endsWith('/customers/:customerId/merge'))
    return {
      sourceId: currentIds?.customerId,
      targetId: currentIds?.appointmentId,
      phone: '+48500600700',
      email: 'card@example.com',
      sourceVersion: 1,
      targetVersion: 1,
    };
  if (p.endsWith('/platform-access/:stopId/reply')) return { text: 'Hacked' };
  if (p.endsWith('/appointments/:appointmentId/no-shows-paid')) return { version: 1 };
  if (p.endsWith('/appointments/:appointmentId/note')) return { version: 1, note: 'Visit' };
  if (p.endsWith('/reports/settlement/reminder'))
    return { date: DATE, staffId: currentIds?.staffId, action: 'unlock' };
  if (p.endsWith('/reports/settlement'))
    return { date: DATE, staffId: currentIds?.staffId, snapshot: '0'.repeat(64) };
  if (p.endsWith('/reports/till-close')) return { date: DATE, countedCashGrosze: 1000 };
  if (p.endsWith('/reports/vat-settings')) return { vatPayer: false };
  if (p.endsWith('/reports/sales-tax-settings')) return { servicePercent: 0, productPercent: 8.25 };
  if (p.endsWith('/reports/commissions'))
    return {
      rule: { commissionPercent: 99 },
      staff: [{ staffId: currentIds?.staffId, before: { commissionPercent: null } }],
    };
  if (p.endsWith('/reports/commissions/:staffId')) return { commissionPercent: 99 };
  if (p.endsWith('/appointments/:appointmentId/picks'))
    return { marketOfferIds: [currentIds?.marketOfferId] };
  if (p.endsWith('/appointments/:appointmentId/used-products/:productId')) return { used: true };
  if (p.endsWith('/counter-sales/:saleId/cancel')) return {};
  if (p.endsWith('/counter-sales')) {
    return {
      items: [
        { productId: currentIds?.productId, quantity: 1, unitPriceGrosze: 1, available: null },
      ],
      paymentMethod: 'cash',
    };
  }
  if (p.endsWith('/appointments/:appointmentId/products/:saleId')) return { saleStaffId: null };
  if (p.endsWith('/appointments/:appointmentId/products')) {
    return { productId: currentIds?.productId };
  }
  if (p.endsWith('/gift-vouchers/:voucherId/redeem')) return { amountGrosze: 100 };
  if (p.endsWith('/gift-vouchers/:voucherId/cash-out')) return { amountGrosze: 100 };
  if (p.endsWith('/gift-vouchers/:voucherId/cancel')) return {};
  if (p.endsWith('/gift-vouchers/:voucherId/uses/:useId/undo')) return {};
  if (p.endsWith('/gift-vouchers/:voucherId')) return { recipient: 'Jan' };
  if (p.endsWith('/gift-voucher-orders/:orderId/pay')) return { paymentMethod: 'cash' };
  if (p.endsWith('/gift-voucher-settings'))
    return { enabled: true, presetsGrosze: [100], minGrosze: 100, maxGrosze: 100 };
  if (p.endsWith('/gift-vouchers')) return { amountGrosze: 10000 };
  if (p.endsWith('/products/stocktake')) {
    return { counts: [{ productId: currentIds?.productId, quantity: 7 }] };
  }
  if (p.endsWith('/products/delivery')) {
    return { items: [{ productId: currentIds?.productId, quantity: 5 }] };
  }
  if (p.endsWith('/products/:productId/restock')) return { quantity: 5 };
  if (p.endsWith('/products/:productId/write-off')) return { quantity: 1 };
  if (p.endsWith('/products/:productId')) return { priceGrosze: 1 };
  if (p.endsWith('/products')) return { name: 'Hacked', priceGrosze: 1 };
  if (p.endsWith('/shop/catalog/:cardId')) return { name: 'Hacked' };
  if (p.endsWith('/reservations/:reservationId/hand-over')) return {};
  if (p.endsWith('/reservations/:reservationId/cancel')) return {};
  if (p.endsWith('/shop/catalog/form'))
    return { name: 'Hacked', status: 'active', priceGrosze: 100 };
  if (p.endsWith('/shop/catalog')) return { name: 'Hacked' };
  if (p.endsWith('/shop/integrations/base/import')) return { items: [{ externalId: '1' }] };
  if (p.endsWith('/shop/integrations/base/sync')) return {};
  if (p.endsWith('/shop/integrations/base/orders')) return { enabled: false };
  // The salon is checked before the file is read: any body reaches the access check.
  if (p.endsWith('/shop/integrations/feed')) return PNG;
  if (p.endsWith('/shop/integrations/feed/:feedId/import')) return { items: [{ key: 'A' }] };
  if (p.endsWith('/shop/integrations/base') && route.method === 'put') {
    return { token: '0000000-0000000-HACKEDHACKEDHACKED' };
  }
  if (p.endsWith('/shop/integrations/base')) {
    return { inventoryId: '1', priceGroupId: '1', warehouseId: 'bl_1' };
  }
  if (p.endsWith('/reports/till-movements')) {
    return { date: DATE, kind: 'out', amountGrosze: 1000, note: 'Hacked' };
  }
  if (p.endsWith('/loyalty/program')) {
    return {
      version: 0,
      enabled: true,
      mode: 'points',
      stampsPerVisit: 1,
      pointsPerUnit: 1000,
      spendUnitGrosze: 1,
      minSpendGrosze: 0,
      pointsValidityDays: null,
      maxDiscountPercent: 100,
      allowStacking: true,
      marketplaceEnabled: true,
    };
  }
  if (p.endsWith('/loyalty/referral'))
    return { version: 0, enabled: false, friendPercent: 90, rewardGrosze: 99900 };
  if (p.endsWith('/staff/:staffId/languages')) return { languages: ['pl'] };
  if (p.endsWith('/staff/:staffId/link-me')) return {};
  if (p.endsWith('/loyalty/tiers')) {
    return {
      basis: 'visits',
      periodDays: 365,
      tiers: [{ name: 'VIP', threshold: 1, discountPercent: 50 }],
    };
  }
  if (p.endsWith('/loyalty/bonus-rules')) {
    return { rules: [{ name: 'Hacked', weekdays: [1], multiplier: 10 }] };
  }
  if (p.endsWith('/loyalty/rewards/:rewardId')) return { version: 1, ...REWARD };
  if (p.endsWith('/loyalty/rewards')) return REWARD;
  if (p.endsWith('/adjustments')) return { points: 1000, reason: 'Hacked' };
  if (p.endsWith('/redemptions')) return { rewardId: currentIds?.rewardId };
  if (p.endsWith('/coupons/:couponId/cancel')) return { version: 1 };
  if (p.endsWith('/coupons/:couponId/remove')) return { version: 1 };
  if (p.endsWith('/tier-discount') || p.endsWith('/tier-discount/remove')) return { version: 1 };
  if (p.endsWith('/waitlist/:entryId/remove')) return {};
  if (p.endsWith('/notification-preview')) return { kind: 'days' };
  if (p.endsWith('/review-settings')) return { version: 0, enabled: true, requestHours: 2 };
  if (p.endsWith('/staff-alert-settings')) return { version: 0, morningSummary: false };
  if (p.endsWith('/reports/plan-settings')) {
    return {
      version: 0,
      from: '2100-01-01',
      fullDayMinutes: 480,
      amountGrosze: 1,
      staff: [],
      staffSeesOwn: true,
      staffSeesAll: true,
    };
  }
  if (p.endsWith('/my-analysis/goal')) return { version: 0, amountGrosze: 800_000 };
  if (p.endsWith('/rebook-offer')) return {};
  if (p.endsWith('/till-check/card')) return { date: DATE, countedCardGrosze: 100 };
  if (p.endsWith('/reviews/:reviewId/reply')) return { text: 'Hacked' };
  if (p.endsWith('/cancellation-guard/clients/:customerId/release')) return { note: 'Hacked' };
  if (p.endsWith('/cancellation-guard/clients/:customerId/rule')) return { rule: 'trusted' };
  if (p.endsWith('/cancellation-guard')) {
    return {
      version: 0,
      enabled: true,
      maxChanges: 1,
      windowHours: 24,
      lateCancelMinutes: null,
      maxNoShows: null,
      action: 'phone_only',
    };
  }
  if (p.endsWith('/daily-report/settings')) return { version: 0, enabled: true };
  if (p.endsWith('/services/:serviceId/staff-durations')) return { durations: [] };
  if (p.endsWith('/promo-codes/:promoId/stop')) return { version: 1 };
  if (p.endsWith('/promo-codes') || p.endsWith('/promo-codes/:promoId'))
    return {
      code: 'HACK',
      percent: 100,
      amountGrosze: null,
      serviceIds: [],
      validUntil: null,
      ...(route.method === 'put' ? { version: 1 } : {}),
    };
  if (p.endsWith('/happy-hours')) {
    return { rules: [{ weekdays: [1], start: '10:00', end: '12:00', discountPercent: 50 }] };
  }
  if (p.endsWith('/appointments/:appointmentId/coupons')) {
    return { version: 1, couponId: currentIds?.couponId };
  }
  if (p.endsWith('/loyalty/earn-rules')) {
    return { rules: [{ serviceId: currentIds?.serviceId, points: 50 }] };
  }
  if (p.endsWith('/appointments')) {
    return { ...appointmentBody(), allowOutsideHours: true };
  }
  if (p.endsWith('/working-hours/overrides/:date')) {
    return { intervals: [{ start: '09:00', end: '10:00' }] };
  }
  if (p.endsWith('/working-hours')) return { days: [] };
  if (p.endsWith('/time-off')) return { start: `${DATE}T09:00`, end: `${DATE}T10:00` };
  if (p.endsWith('/services/:serviceId/staff')) return { staffIds: [] };
  if (p.endsWith('/staff/order')) return { staffIds: [currentIds?.staffId] };
  if (p.endsWith('/services/order')) return { serviceIds: [currentIds?.serviceId] };
  if (p.endsWith('/staff/:staffId/leaving')) return { version: 1 };
  if (p.endsWith('/staff/:staffId/calendar-link'))
    return { otherStaffId: currentIds?.staffId, linked: true };
  if (p.endsWith('/leaving/appointments/:appointmentId/transfer'))
    return { version: 1, toStaffId: currentIds?.staffId };
  if (p.endsWith('/staff/:staffId/services')) return { serviceIds: [] };
  if (p.endsWith('/staff/:staffId')) return { version: 1, displayName: 'Hacked' };
  if (p.endsWith('/staff')) return { displayName: 'Hacked' };
  if (p.endsWith('/services/:serviceId')) return { version: 1, name: 'Hacked' };
  if (p.endsWith('/services')) return { name: 'Hacked', durationMinutes: 30, priceGrosze: 100 };
  if (p.endsWith('/locations/:locationId')) return { version: 1, name: 'Hacked' };
  if (p.endsWith('/locations')) return LOCATION;
  if (p.endsWith('/organizations/:orgId')) return { name: 'Hacked' };
  throw new Error(`isolation.spec.ts: add a valid body for ${route.method.toUpperCase()} ${p}`);
}

function urlFor(route: Route, ids: Ids): string {
  const path = route.path.replace(/:(\w+)/g, (_, param: string) => {
    if (param in ids) return ids[param as keyof Ids];
    throw new Error(`isolation.spec.ts: add an id for ":${param}" (${route.path})`);
  });
  if (route.method === 'post' && route.path.endsWith('/photos/portfolio/:staffId'))
    return `${path}?serviceId=${ids.serviceId}&caption=Fade`;
  if (path.endsWith('/availability')) {
    return `${path}?serviceId=${ids.serviceId}&from=${DATE}&to=${DATE}`;
  }
  if (path.endsWith('/appointments/price')) {
    return `${path}?serviceId=${ids.serviceId}&staffId=${ids.staffId}&start=${DATE}T10:00:00Z`;
  }
  if (
    path.endsWith('/till-close') ||
    path.endsWith('/till-history') ||
    path.endsWith('/reports/settlement') ||
    path.endsWith('/reports/day-summary') ||
    path.endsWith('/reports/day-net') ||
    path.endsWith('/reports/day-report') ||
    path.endsWith('/reports/plan') ||
    path.endsWith('/till-check') ||
    path.endsWith('/day-sales') ||
    path.endsWith('/daily-report')
  )
    return `${path}?date=${DATE}`;
  if (path.endsWith('/my-statement')) return `${path}?month=2027-01`;
  if (
    [
      '/appointments',
      '/time-blocks',
      '/calendar',
      '/reports',
      '/visits-csv',
      '/till-csv',
      '/payout-csv',
      '/products-csv',
      '/stock-history-csv',
    ].some((end) => path.endsWith(end))
  ) {
    return `${path}?from=${DATE}&to=${DATE}`;
  }
  return path;
}

/** Body for creating an appointment; ids filled in per request by `send`. */
let currentIds: Ids | undefined;
let drinkPhoto: Buffer;
function appointmentBody(): object {
  return {
    serviceId: currentIds?.serviceId,
    staffId: currentIds?.staffId,
    start: '2027-01-11T12:00:00.000Z',
    customer: { name: 'Hacker', phone: '+48500000000' },
  };
}

/** Pictures are sent as they are (image/png), everything else as JSON. */
function withType(req: ReturnType<ReturnType<TestContext['http']>['post']>, body: object) {
  return Buffer.isBuffer(body)
    ? req.set('Content-Type', body === drinkPhoto ? 'image/jpeg' : 'image/png').send(body)
    : req.send(body);
}

function send(route: Route, url: string, user: SignedInUser) {
  const agent = ctx.http();
  switch (route.method) {
    case 'get':
      return agent.get(url).set(user.auth);
    case 'delete':
      return agent.delete(url).set(user.auth);
    case 'post':
      if (route.path.endsWith('/result-photos')) {
        return withType(
          agent.post(url).query({ label: 'after', consent: 'true' }).set(user.auth),
          validBody(route),
        );
      }
      if (route.path.endsWith('/sellers')) {
        return agent
          .post(url)
          .set(user.auth)
          .set('Idempotency-Key', 'seller-isolation')
          .send(validBody(route));
      }
      return withType(agent.post(url).set(user.auth), validBody(route));
    case 'patch':
      return agent.patch(url).set(user.auth).send(validBody(route));
    case 'put':
      return withType(agent.put(url).set(user.auth), validBody(route));
    default:
      throw new Error(`isolation.spec.ts: unsupported method ${route.method}`);
  }
}

/** Creates a service, a staff member with hours, a special day and time off. */
async function seedLocation(
  user: SignedInUser,
  org: { orgId: string; locationId: string },
): Promise<Ids> {
  const base = `/v1/organizations/${org.orgId}/locations/${org.locationId}`;
  const drink = await ctx.prisma.locationDrink.create({
    data: { locationId: org.locationId, name: 'Cola', position: 0 },
  });
  const serviceCategory = await ctx
    .http()
    .post(`${base}/service-categories`)
    .set(user.auth)
    .send({ name: 'Włosy' })
    .expect(201);
  const service = await ctx
    .http()
    .post(`${base}/services`)
    .set(user.auth)
    .send({
      name: 'Strzyżenie',
      durationMinutes: 30,
      priceGrosze: 6000,
      categoryId: serviceCategory.body.id,
      color: '#3366FF',
    })
    .expect(201);
  const staff = await ctx
    .http()
    .post(`${base}/staff`)
    .set(user.auth)
    .send({ displayName: 'Kasia', serviceIds: [service.body.id] })
    .expect(201);
  const staffUrl = `${base}/staff/${staff.body.id}`;
  await ctx
    .http()
    .put(`${staffUrl}/working-hours`)
    .set(user.auth)
    .send({ days: [{ weekday: 1, intervals: [{ start: '09:00', end: '17:00' }] }] })
    .expect(200);
  await ctx
    .http()
    .put(`${staffUrl}/working-hours/overrides/${DATE}`)
    .set(user.auth)
    .send({ intervals: [{ start: '10:00', end: '14:00' }] })
    .expect(200);
  const timeOff = await ctx
    .http()
    .post(`${staffUrl}/time-off`)
    .set(user.auth)
    .send({ start: '2027-02-01T00:00', end: '2027-02-08T00:00' })
    .expect(201);
  const appointment = await ctx
    .http()
    .post(`${base}/appointments`)
    .set(user.auth)
    .send({
      serviceId: service.body.id,
      staffId: staff.body.id,
      start: APPOINTMENT_START,
      customer: { name: 'Jan Kowalski', phone: '+48600100200', email: 'jan@example.com' },
    })
    .expect(201);
  const series = await ctx
    .http()
    .post(`${base}/time-blocks/series`)
    .set(user.auth)
    .send({
      staffId: staff.body.id,
      start: '2027-01-19T08:00:00.000Z',
      end: '2027-01-19T09:00:00.000Z',
      weeks: 2,
    })
    .expect(201);
  const block = await ctx
    .http()
    .post(`${base}/time-blocks`)
    .set(user.auth)
    .send({
      staffId: staff.body.id,
      start: '2027-01-12T08:00:00.000Z',
      end: '2027-01-12T09:00:00.000Z',
      reason: 'Szkolenie',
    })
    .expect(201);
  const category = await ctx
    .http()
    .post(`/v1/organizations/${org.orgId}/staff-categories`)
    .set(user.auth)
    .send({ name: 'Senior', permissions: { viewClientContacts: true } })
    .expect(201);
  const staffUser = await ctx.prisma.user.create({
    data: { email: `staff-${org.orgId}@example.com`, passwordHash: 'not-used', name: 'Staff' },
  });
  const membership = await ctx.prisma.membership.create({
    data: {
      userId: staffUser.id,
      organizationId: org.orgId,
      role: 'staff',
      staffCategoryId: category.body.id,
      locations: { create: [{ locationId: org.locationId }] },
    },
  });
  const invitation = await ctx
    .http()
    .post(`/v1/organizations/${org.orgId}/invitations`)
    .set(user.auth)
    .send({
      email: `invited-${org.orgId}@example.com`,
      role: 'staff',
      locationIds: [org.locationId],
    })
    .expect(201);
  const photo = await ctx
    .http()
    .post(`${base}/photos`)
    .set(user.auth)
    .set('Content-Type', 'image/png')
    .send(await sampleImage('png'))
    .expect(201);
  await ctx
    .http()
    .put(`${staffUrl}/photo`)
    .set(user.auth)
    .set('Content-Type', 'image/png')
    .send(await sampleImage('png'))
    .expect(200);
  await ctx
    .http()
    .put(`/v1/organizations/${org.orgId}/loyalty/program`)
    .set(user.auth)
    .send({
      version: 0,
      enabled: true,
      mode: 'stamps',
      stampsPerVisit: 1,
      pointsPerUnit: 0,
      spendUnitGrosze: 10000,
      minSpendGrosze: 0,
      pointsValidityDays: null,
      maxDiscountPercent: 50,
      allowStacking: false,
      marketplaceEnabled: false,
    })
    .expect(200);
  await ctx
    .http()
    .put(`${base}/loyalty/earn-rules`)
    .set(user.auth)
    .send({ rules: [{ serviceId: service.body.id, points: 2 }] })
    .expect(200);
  const loyalty = `/v1/organizations/${org.orgId}/loyalty`;
  const customerId = appointment.body.customer.id;
  const reward = await ctx
    .http()
    .post(`${loyalty}/rewards`)
    .set(user.auth)
    .send({ name: '−10%', kind: 'discount_percent', discountPercent: 10, cost: 2 })
    .expect(201);
  await ctx
    .http()
    .post(`${loyalty}/accounts/${customerId}/adjustments`)
    .set(user.auth)
    .send({ points: 5, reason: 'Start' })
    .expect(201);
  const coupon = await ctx
    .http()
    .post(`${loyalty}/accounts/${customerId}/redemptions`)
    .set(user.auth)
    .send({ rewardId: reward.body.id })
    .expect(201);
  // A client waiting for a free time (task 50c).
  const entry = await ctx.prisma.waitlistEntry.create({
    data: {
      locationId: org.locationId,
      serviceId: service.body.id,
      date: new Date(`${DATE}T00:00:00.000Z`),
      name: 'Waiting Client',
      email: `waiting-${org.orgId}@example.com`,
      tokenHash: `isolation-${org.orgId}`,
    },
  });
  // A client's review of the visit (task 165b), for the salon's answer (task 211).
  const review = await ctx.prisma.visitReview.create({
    data: {
      appointmentId: appointment.body.id,
      locationId: org.locationId,
      staffId: staff.body.id,
      rating: 5,
      text: 'Super',
    },
  });
  // Cash taken out of the till (task 236).
  const movement = await ctx.prisma.tillMovement.create({
    data: {
      locationId: org.locationId,
      date: new Date(`${DATE}T00:00:00.000Z`),
      kind: 'out',
      amountGrosze: 1000,
      note: 'Ręczniki',
      createdByName: 'Owner',
    },
  });
  // A product sold at the visit (task 394).
  const product = await ctx.prisma.product.create({
    data: { locationId: org.locationId, name: 'Pomada', priceGrosze: 4500 },
  });
  const sale = await ctx.prisma.productSale.create({
    data: {
      locationId: org.locationId,
      appointmentId: appointment.body.id,
      productId: product.id,
      name: 'Pomada',
      quantity: 1,
      unitPriceGrosze: 4500,
    },
  });
  // A gift voucher with what is left on it (task 490).
  const voucher = await ctx.prisma.giftVoucher.create({
    data: {
      locationId: org.locationId,
      code: org.locationId.slice(0, 8).toUpperCase(),
      amountGrosze: 10000,
      balanceGrosze: 8000,
    },
  });
  // A payment with it, to be undone (task 530).
  const voucherUse = await ctx.prisma.giftVoucherUse.create({
    data: { voucherId: voucher.id, amountGrosze: 2000 },
  });
  // A product the client put aside for the visit (task Q3, part 4).
  const reservation = await ctx.prisma.productReservation.create({
    data: {
      locationId: org.locationId,
      appointmentId: appointment.body.id,
      productId: product.id,
      name: 'Pomada',
      quantity: 1,
      unitPriceGrosze: 4500,
    },
  });
  const order = await ctx.prisma.shopOrder.create({
    data: {
      locationId: org.locationId,
      tokenHash: org.locationId,
      name: 'Jan',
      email: 'jan@example.com',
      phone: '+48600100200',
      street: 'Polna 2',
      postalCode: '00-001',
      city: 'Warszawa',
      locale: 'pl',
      currency: 'PLN',
      shippingGrosze: 1000,
      totalGrosze: 5500,
      items: {
        create: { productId: product.id, name: product.name, unitPriceGrosze: 4500, quantity: 1 },
      },
    },
  });
  // A card this salon made in the platform catalogue (task Q3); the product is its offer.
  const card = await ctx.prisma.catalogProduct.create({
    data: { name: 'Pomada', createdByLocationId: org.locationId },
  });
  await ctx.prisma.product.update({
    where: { id: product.id },
    data: {
      catalogProductId: card.id,
      inSalonShop: true,
      stockQuantity: 5,
      country: 'PL',
      currency: 'PLN',
    },
  });
  const feed = await ctx.prisma.shopFeedUpload.create({
    data: {
      locationId: org.locationId,
      format: 'csv',
      rows: [{ key: 'A', name: 'Pomada', price: 10, currency: null }],
    },
  });
  const seller = await ctx.prisma.seller.create({
    data: {
      organizationId: org.orgId,
      name: 'Shop',
      locations: { create: { locationId: org.locationId } },
    },
  });
  const offer = await ctx.prisma.sellerOffer.findUniqueOrThrow({
    where: { legacyProductId: product.id },
  });
  const lot = await ctx.prisma.lot.create({
    data: { variantId: offer.variantId!, manufacturer: 'Lab', code: 'A', paoMonths: 6 },
  });
  await reconcileLot(
    ctx.prisma,
    { warehouseId: org.locationId, sellerId: seller.id, productId: product.id },
    lot.id,
    5,
  );
  const compliance = await ctx
    .http()
    .post(
      '/v1/organizations/' +
        org.orgId +
        '/sellers/' +
        seller.id +
        '/offers/' +
        product.id +
        '/compliance',
    )
    .set(user.auth)
    .send({ country: 'PL', lotId: lot.id, version: 0, dossier })
    .expect(201);
  const promo = await ctx.prisma.promoCode.create({
    data: { locationId: org.locationId, code: 'ZIMA20', percent: 20, serviceIds: [] },
  });
  // A voucher ordered in the client app. It shares the id of the shop order: another table, and
  // both addresses have :orderId.
  await ctx.prisma.giftVoucherOrder.create({
    data: {
      id: order.id,
      locationId: org.locationId,
      number: 4821,
      amountGrosze: 10000,
      buyerName: 'Jan',
      gift: false,
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  await ctx.prisma.giftVoucherSettings.create({ data: { locationId: org.locationId } });
  const returned = await ctx.prisma.shopReturn.create({
    data: {
      orderId: order.id,
      requestId: crypto.randomUUID(),
      kind: 'damaged',
      photos: { create: { slot: 1, contentType: 'image/png', data: PNG } },
    },
  });
  const work = await ctx.prisma.invibWork.create({
    data: {
      appointment: { connect: { id: appointment.body.id } },
      location: { connect: { id: org.locationId } },
      staff: { connect: { id: staff.body.id } },
      width: 1,
      height: 1,
      photo: {
        create: {
          locationId: org.locationId,
          artistId: staff.body.id,
          contentType: 'image/png',
          sizeBytes: PNG.length,
          data: new Uint8Array(PNG),
        },
      },
    },
  });
  const stop = await ctx.prisma.platformAccessEvent.create({
    data: {
      locationId: org.locationId,
      channel: 'booking',
      version: 1,
      action: 'stop',
      actorUserId: crypto.randomUUID(),
      text: 'Checked by the platform',
    },
  });
  return {
    workId: work.id,
    promoId: promo.id,
    orgId: org.orgId,
    sellerId: seller.id,
    lotId: lot.id,
    complianceId: compliance.body.id,
    locationId: org.locationId,
    serviceId: service.body.id,
    staffId: staff.body.id,
    timeOffId: timeOff.body.id,
    date: DATE,
    appointmentId: appointment.body.id,
    customerId: appointment.body.customer.id,
    categoryId: category.body.id,
    membershipId: membership.id,
    blockId: block.body.id,
    seriesId: series.body.seriesId,
    serviceCategoryId: serviceCategory.body.id,
    invitationId: invitation.body.id,
    photoId: photo.body.id,
    drinkId: drink.id,
    rewardId: reward.body.id,
    couponId: coupon.body.id,
    entryId: entry.id,
    reviewId: review.id,
    movementId: movement.id,
    productId: product.id,
    marketOfferId: product.marketOfferId,
    saleId: sale.id,
    voucherId: voucher.id,
    useId: voucherUse.id,
    code: voucher.code,
    cardId: card.id,
    feedId: feed.id,
    orderId: order.id,
    returnId: returned.id,
    slot: '1',
    reservationId: reservation.id,
    stopId: stop.id,
  };
}

/** Everything organization B owns, to compare before and after the attack. */
async function snapshotOf(ids: Ids) {
  return {
    returns: await ctx.prisma.shopReturn.findMany({
      where: { order: { locationId: ids.locationId } },
      include: { photos: true },
    }),
    platform: await ctx.prisma.platformAccessEvent.findMany({
      where: { locationId: ids.locationId },
    }),
    organization: await ctx.prisma.organization.findUnique({ where: { id: ids.orgId } }),
    dossiers: await ctx.prisma.cosmeticCompliance.findMany({ where: { sellerId: ids.sellerId } }),
    sellers: await ctx.prisma.seller.findMany({
      where: { organizationId: ids.orgId },
      include: { locations: true, profile: true, countries: true },
    }),
    location: await ctx.prisma.location.findUnique({ where: { id: ids.locationId } }),
    promoCodes: await ctx.prisma.promoCode.findMany({ where: { locationId: ids.locationId } }),
    services: await ctx.prisma.service.findMany({ where: { locationId: ids.locationId } }),
    staff: await ctx.prisma.staffMember.findMany({
      where: { locationId: ids.locationId },
      include: { services: true, workingHours: true, overrides: true, timeOff: true },
    }),
    appointments: await ctx.prisma.appointment.findMany({
      where: { locationId: ids.locationId },
      include: { events: true },
    }),
    customers: await ctx.prisma.customer.findMany({ where: { organizationId: ids.orgId } }),
    staffCategories: await ctx.prisma.staffCategory.findMany({
      where: { organizationId: ids.orgId },
    }),
    memberships: await ctx.prisma.membership.findMany({ where: { organizationId: ids.orgId } }),
    timeBlocks: await ctx.prisma.timeBlock.findMany({ where: { locationId: ids.locationId } }),
    serviceCategories: await ctx.prisma.serviceCategory.findMany({
      where: { locationId: ids.locationId },
    }),
    invitations: await ctx.prisma.invitation.findMany({ where: { organizationId: ids.orgId } }),
    loyalty: await ctx.prisma.loyaltyProgram.findMany({
      where: { organizationId: ids.orgId },
      include: {
        earnRules: true,
        rewards: true,
        accounts: { include: { transactions: true, coupons: true } },
      },
    }),
    drinkMenu: await ctx.prisma.locationDrink.findMany({ where: { locationId: ids.locationId } }),
    works: await ctx.prisma.invibWork.findMany({
      where: { locationId: ids.locationId },
      orderBy: { id: 'asc' },
    }),
    photos: await ctx.prisma.photo.findMany({
      where: { locationId: ids.locationId },
      select: { id: true, staffId: true, sizeBytes: true },
      orderBy: { id: 'asc' },
    }),
    waitlist: await ctx.prisma.waitlistEntry.findMany({ where: { locationId: ids.locationId } }),
    reviews: await ctx.prisma.visitReview.findMany({ where: { locationId: ids.locationId } }),
    tillMovements: await ctx.prisma.tillMovement.findMany({
      where: { locationId: ids.locationId },
    }),
    products: await ctx.prisma.product.findMany({ where: { locationId: ids.locationId } }),
    usedProducts: await ctx.prisma.visitUsedProduct.findMany({
      where: { appointment: { locationId: ids.locationId } },
    }),
    orders: await ctx.prisma.shopOrder.findMany({
      where: { locationId: ids.locationId },
      include: { items: true },
    }),
    productReservations: await ctx.prisma.productReservation.findMany({
      where: { locationId: ids.locationId },
    }),
    catalogCards: await ctx.prisma.catalogProduct.findMany({
      where: { createdByLocationId: ids.locationId },
    }),
    productSales: await ctx.prisma.productSale.findMany({ where: { locationId: ids.locationId } }),
    giftVouchers: await ctx.prisma.giftVoucher.findMany({
      where: { locationId: ids.locationId },
      include: { uses: true },
    }),
    giftVoucherOrders: await ctx.prisma.giftVoucherOrder.findMany({
      where: { locationId: ids.locationId },
    }),
    giftVoucherSettings: await ctx.prisma.giftVoucherSettings.findMany({
      where: { locationId: ids.locationId },
    }),
  };
}

let ctx: TestContext;
let alice: SignedInUser;
let aliceIds: Ids;
let bobIds: Ids;

beforeAll(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
  drinkPhoto = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'red' } })
    .jpeg()
    .toBuffer();
  alice = await signUp(ctx, 'alice@example.com');
  aliceIds = await seedLocation(alice, await createOrgWithLocation(ctx, alice, 'Alice Salon'));
  const bob = await signUp(ctx, 'bob@example.com');
  bobIds = await seedLocation(bob, await createOrgWithLocation(ctx, bob, 'Bob Barber'));
});

afterAll(async () => {
  await ctx.app.close();
});

describe('tenant isolation', () => {
  const scoped = () => discoverRoutes(ctx).filter((r) => r.path.includes(':orgId'));

  it('finds the organization-scoped endpoints', () => {
    expect(scoped().length).toBeGreaterThanOrEqual(20);
  });

  const scenarios: { name: string; ids: () => Ids; applies: (r: Route) => boolean }[] = [
    {
      name: "B's organization",
      ids: () => bobIds,
      applies: () => true,
    },
    {
      name: "B's seller or shop location under A's organization",
      ids: () => ({ ...bobIds, orgId: aliceIds.orgId }),
      applies: (r) =>
        r.path.includes(':sellerId') || (r.method === 'post' && r.path.endsWith('/sellers')),
    },
    {
      name: "B's dossier and LOT under A's own offer",
      ids: () => ({ ...aliceIds, complianceId: bobIds.complianceId, lotId: bobIds.lotId }),
      applies: (r) => r.path.includes('/offers/:productId/compliance'),
    },
    {
      name: "B's location under A's organization",
      ids: () => ({ ...bobIds, orgId: aliceIds.orgId }),
      applies: (r) => r.path.includes(':locationId'),
    },
    {
      name: "B's services and staff under A's own location",
      ids: () => ({ ...bobIds, orgId: aliceIds.orgId, locationId: aliceIds.locationId }),
      applies: (r) =>
        /:(serviceId|staffId|appointmentId|customerId|categoryId|membershipId|blockId|seriesId|serviceCategoryId|invitationId|photoId|workId|drinkId|rewardId|couponId|promoId|entryId|movementId|productId|saleId|orderId|stopId)/.test(
          r.path,
        ) ||
        r.path.endsWith('/availability') ||
        r.path.endsWith('/appointments/price'),
    },
    {
      name: "B's time off under A's own staff member",
      ids: () => ({ ...aliceIds, timeOffId: bobIds.timeOffId }),
      applies: (r) => r.path.includes(':timeOffId'),
    },
  ];

  for (const scenario of scenarios) {
    it(`returns 404 and changes nothing: ${scenario.name}`, async () => {
      const before = await snapshotOf(bobIds);
      const routes = scoped().filter(scenario.applies);
      expect(routes.length).toBeGreaterThan(0);

      for (const route of routes) {
        currentIds = scenario.ids();
        const res = await send(route, urlFor(route, currentIds), alice);
        const label = `${route.method.toUpperCase()} ${route.path}`;
        expect(res.status, label).toBe(404);
        expect(res.body.error?.code, label).toBe('NOT_FOUND');
      }

      expect(await snapshotOf(bobIds)).toEqual(before);
    });
  }

  it('answers the same for a non-existent or malformed organization id', async () => {
    await ctx
      .http()
      .get('/v1/organizations/00000000-0000-7000-8000-000000000000/locations')
      .set(alice.auth)
      .expect(404);
    await ctx.http().get('/v1/organizations/not-a-uuid/locations').set(alice.auth).expect(404);
  });

  it("does not list another organization's data", async () => {
    const orgs = await ctx.http().get('/v1/organizations').set(alice.auth).expect(200);
    expect(orgs.body.map((o: { name: string }) => o.name)).toEqual(['Alice Salon']);
  });

  it("cannot assign another location's service to own staff", async () => {
    const res = await ctx
      .http()
      .put(
        `/v1/organizations/${aliceIds.orgId}/locations/${aliceIds.locationId}/staff/${aliceIds.staffId}/services`,
      )
      .set(alice.auth)
      .send({ serviceIds: [bobIds.serviceId] })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it("cannot put own service into another location's category", async () => {
    const res = await ctx
      .http()
      .patch(
        `/v1/organizations/${aliceIds.orgId}/locations/${aliceIds.locationId}/services/${aliceIds.serviceId}`,
      )
      .set(alice.auth)
      .send({ version: 1, categoryId: bobIds.serviceCategoryId })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it("cannot invite into another organization's location or staff profile", async () => {
    const url = `/v1/organizations/${aliceIds.orgId}/invitations`;
    const other = await ctx
      .http()
      .post(url)
      .set(alice.auth)
      .send({ email: 'x1@example.com', role: 'staff', locationIds: [bobIds.locationId] })
      .expect(400);
    expect(other.body.error.code).toBe('VALIDATION_ERROR');
    const profile = await ctx
      .http()
      .post(url)
      .set(alice.auth)
      .send({
        email: 'x2@example.com',
        role: 'staff',
        locationIds: [aliceIds.locationId],
        staffMemberId: bobIds.staffId,
      })
      .expect(400);
    expect(profile.body.error.code).toBe('VALIDATION_ERROR');
  });
});

/**
 * Audit 08.12.2026 (scenario SEC-ROLE-*): role separation inside one's own salon. A plain
 * "Specjalista" (no category, no sections) and "Recepcja" call EVERY organization-scoped
 * endpoint of their own salon. Routes are discovered automatically; whatever is not on the
 * reviewed allow-list below must be refused by the server (403, or 404 where the record is
 * hidden from them), so a new owner-only endpoint without a role check fails this test.
 */
describe('role separation inside own salon (audit 08.12)', () => {
  let carol: SignedInUser;
  let carolIds: Ids;
  let specialist: SignedInUser;
  let reception: SignedInUser;

  beforeAll(async () => {
    carol = await signUp(ctx, 'carol@example.com');
    carolIds = await seedLocation(carol, await createOrgWithLocation(ctx, carol, 'Carol Salon'));
    specialist = await signUp(ctx, 'carol-specialist@example.com');
    reception = await signUp(ctx, 'carol-reception@example.com');
    for (const [user, staffAccess] of [
      [specialist, 'specialist'],
      [reception, 'reception'],
    ] as const) {
      await ctx.prisma.membership.create({
        data: {
          userId: user.userId,
          organizationId: carolIds.orgId,
          role: 'staff',
          staffAccess,
          locations: { create: [{ locationId: carolIds.locationId }] },
        },
      });
    }
    // The specialist is Kasia, the salon's only specialist (her own visits are hers).
    await ctx.prisma.staffMember.update({
      where: { id: carolIds.staffId },
      data: { userId: specialist.userId },
    });
  });

  /**
   * Reviewed 08.12.2026 against the documented permission matrix (permissions.ts and the route
   * descriptions): "everyone in the salon" routes, own visits and own profile. Keep this list in
   * step with a deliberate change of permissions — never widen it to make the test pass.
   */
  const SHARED_READS = [
    'GET /v1/organizations/:orgId',
    'GET /v1/organizations/:orgId/customers/:customerId',
    'GET /v1/organizations/:orgId/locations',
    'GET /v1/organizations/:orgId/locations/:locationId',
    'GET /v1/organizations/:orgId/locations/:locationId/appointments',
    'GET /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId',
    'GET /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/coupons',
    // Only for a visit they may settle themselves, see voucher-topup.spec.ts.
    'GET /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/gift-voucher-balance/:code',
    'GET /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/gift-voucher-payments',
    'GET /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/last-visit',
    'GET /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/photos',
    // The work of a visit: a specialist's own visits only (n23-invib.spec.ts).
    'GET /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/invib',
    'GET /v1/organizations/:orgId/locations/:locationId/invib/settings',
    'GET /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/result-photos',
    // N11: the same photos by visits of one client; colleagues' only with both rights (result-photos.spec.ts).
    'GET /v1/organizations/:orgId/locations/:locationId/customers/:customerId/result-photos',
    'GET /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/products',
    // AU-C8: whether «Umów nowy termin» can be sent for a visit they may see.
    'GET /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/rebook-offer',
    'GET /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/reservations',
    'GET /v1/organizations/:orgId/locations/:locationId/availability',
    'GET /v1/organizations/:orgId/locations/:locationId/calendar',
    // Owner 27.12.2026: everyone who works in the salon sells its products over the counter.
    'GET /v1/organizations/:orgId/locations/:locationId/counter-sales/clients',
    'GET /v1/organizations/:orgId/locations/:locationId/counter-sales/products',
    // A specialist gets only the sales they recorded (counter-sales.spec.ts).
    'GET /v1/organizations/:orgId/locations/:locationId/day-sales',
    'GET /v1/organizations/:orgId/locations/:locationId/gift-vouchers/:voucherId',
    'GET /v1/organizations/:orgId/locations/:locationId/gift-vouchers/code/:code',
    'GET /v1/organizations/:orgId/locations/:locationId/happy-hours',
    // «Мои клиенты»: one's own only, no contacts (specialist-clients.spec.ts).
    'GET /v1/organizations/:orgId/locations/:locationId/my-clients',
    // AU-C10: one's own statement only (another specialist's → 403, monthly-reports.spec.ts).
    'GET /v1/organizations/:orgId/locations/:locationId/my-statement',
    // N34: without the owner's permission there are no numbers (n34-salon-plan.spec.ts).
    'GET /v1/organizations/:orgId/locations/:locationId/reports/plan',
    // «Ждут места ко мне»: one's own only (specialist-clients.spec.ts).
    'GET /v1/organizations/:orgId/locations/:locationId/waitlist/mine',
    'GET /v1/organizations/:orgId/locations/:locationId/photos',
    'GET /v1/organizations/:orgId/locations/:locationId/photos/portfolio',
    'GET /v1/organizations/:orgId/locations/:locationId/photos/portfolio/:staffId',
    'GET /v1/organizations/:orgId/locations/:locationId/photos/profile',
    'GET /v1/organizations/:orgId/locations/:locationId/products',
    'GET /v1/organizations/:orgId/locations/:locationId/reviews',
    'GET /v1/organizations/:orgId/locations/:locationId/service-categories',
    'GET /v1/organizations/:orgId/locations/:locationId/services',
    'GET /v1/organizations/:orgId/locations/:locationId/services/:serviceId',
    'GET /v1/organizations/:orgId/locations/:locationId/shop/catalog',
    'GET /v1/organizations/:orgId/locations/:locationId/shop/catalog/:cardId',
    'GET /v1/organizations/:orgId/locations/:locationId/shop/reservations',
    'GET /v1/organizations/:orgId/locations/:locationId/staff',
    'GET /v1/organizations/:orgId/locations/:locationId/staff-prices',
    'GET /v1/organizations/:orgId/locations/:locationId/staff/:staffId',
    'GET /v1/organizations/:orgId/locations/:locationId/staff/:staffId/time-off',
    'GET /v1/organizations/:orgId/locations/:locationId/staff/:staffId/working-hours',
    'GET /v1/organizations/:orgId/locations/:locationId/time-blocks',
    'GET /v1/organizations/:orgId/permissions',
  ];
  /** Their own visit (changeOwnAppointments, on by default) and their own profile. */
  const VISIT_WRITES = [
    // Every seller may be paid with a voucher; 20 checks an hour (counter-sales.spec.ts).
    'GET /v1/organizations/:orgId/locations/:locationId/counter-sales/gift-voucher-balance/:code',
    // Only their own sales can be cancelled (counter-sales.spec.ts).
    'POST /v1/organizations/:orgId/locations/:locationId/counter-sales',
    'POST /v1/organizations/:orgId/locations/:locationId/counter-sales/:saleId/cancel',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/result-photos',
    'DELETE /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/result-photos',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/approve',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/cancel',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/reschedule',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/status',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/payment',
    'PUT /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/tip',
    'PUT /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/payment-note',
    'PUT /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/note',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/rebook-offer',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/coupons',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/coupons/:couponId/remove',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/tier-discount',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/tier-discount/remove',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/products',
    'DELETE /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/products/:saleId',
    'PUT /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/used-products/:productId',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/reservations/:reservationId/hand-over',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/reservations/:reservationId/cancel',
    // InVib: a specialist's own visits only, for the front desk none (n23-invib.spec.ts).
    'PUT /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/invib/photo',
    'PUT /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/invib/before',
    'DELETE /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/invib/before',
    'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/invib/ask',
    // "Zapłać kartą podarunkową" — everyone in the salon (task 490).
    'POST /v1/organizations/:orgId/locations/:locationId/gift-vouchers/:voucherId/redeem',
  ];
  const ALLOWED = {
    specialist: new Set([
      ...SHARED_READS,
      ...VISIT_WRITES,
      'POST /v1/organizations/:orgId/locations/:locationId/appointments',
      // The sum for the form of a visit they may add.
      'GET /v1/organizations/:orgId/locations/:locationId/appointments/price',
      'PUT /v1/organizations/:orgId/locations/:locationId/staff/:staffId/languages',
      'POST /v1/organizations/:orgId/locations/:locationId/photos/portfolio/:staffId',
      'DELETE /v1/organizations/:orgId/locations/:locationId/photos/portfolio/:staffId/:photoId',
    ]),
    reception: new Set([
      // Takes the payment of a visit, so also of the missed ones before it.
      'POST /v1/organizations/:orgId/locations/:locationId/appointments/:appointmentId/no-shows-paid',
      ...SHARED_READS,
      ...VISIT_WRITES,
      // Front desk: the client list and every calendar, blocks included (permissions.ts RECEPTION).
      'GET /v1/organizations/:orgId/customers',
      'GET /v1/organizations/:orgId/customers/segments',
      'GET /v1/organizations/:orgId/customers/tags',
      'POST /v1/organizations/:orgId/customers',
      'PATCH /v1/organizations/:orgId/customers/:customerId',
      'POST /v1/organizations/:orgId/locations/:locationId/appointments',
      // The sum for the form of a visit they may add.
      'GET /v1/organizations/:orgId/locations/:locationId/appointments/price',
      'PATCH /v1/organizations/:orgId/locations/:locationId/time-blocks/:blockId',
      'DELETE /v1/organizations/:orgId/locations/:locationId/time-blocks/:blockId',
      'DELETE /v1/organizations/:orgId/locations/:locationId/time-blocks/series/:seriesId',
    ]),
  };

  for (const level of ['specialist', 'reception'] as const) {
    it(`${level}: every route outside the reviewed list is refused by the server`, async () => {
      const user = level === 'specialist' ? specialist : reception;
      const routes = discoverRoutes(ctx).filter((r) => r.path.includes(':orgId'));
      const leaks: string[] = [];
      for (const route of routes) {
        const key = `${route.method.toUpperCase()} ${route.path}`;
        if (ALLOWED[level].has(key)) continue;
        currentIds = carolIds;
        const res = await send(route, urlFor(route, carolIds), user);
        if (res.status !== 403 && res.status !== 404) leaks.push(`${res.status} ${key}`);
      }
      expect(leaks).toEqual([]);
    });
  }

  it("a specialist cannot change a colleague's profile, photos or visits", async () => {
    const base = `/v1/organizations/${carolIds.orgId}/locations/${carolIds.locationId}`;
    const ola = await ctx
      .http()
      .post(`${base}/staff`)
      .set(carol.auth)
      .send({ displayName: 'Ola', serviceIds: [carolIds.serviceId] })
      .expect(201);
    await ctx
      .http()
      .put(`${base}/staff/${ola.body.id}/languages`)
      .set(specialist.auth)
      .send({ languages: ['en'] })
      .expect(403);
    await ctx
      .http()
      .post(`${base}/photos/portfolio/${ola.body.id}?serviceId=${carolIds.serviceId}&caption=Fade`)
      .set(specialist.auth)
      .set('Content-Type', 'image/jpeg')
      .send(drinkPhoto)
      .expect(403);
    const visit = (
      await ctx
        .http()
        .post(`${base}/appointments`)
        .set(carol.auth)
        .send({
          serviceId: carolIds.serviceId,
          staffId: ola.body.id,
          start: '2027-01-13T12:00:00.000Z',
          customerId: carolIds.customerId,
          allowOutsideHours: true,
        })
        .expect(201)
    ).body;
    const res = await ctx
      .http()
      .post(`${base}/appointments/${visit.id}/cancel`)
      .set(specialist.auth)
      .send({ version: 1, reason: 'x' });
    expect([403, 404]).toContain(res.status);
    await ctx
      .http()
      .get(`${base}/appointments/${visit.id}/last-visit`)
      .set(specialist.auth)
      .expect(403);
    await ctx
      .http()
      .put(`${base}/appointments/${visit.id}/note`)
      .set(specialist.auth)
      .send({ version: 1, note: 'Visit' })
      .expect(403);
    expect(
      (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } })).status,
    ).toBe('confirmed');
  });
});
