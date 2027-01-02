import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { addDays, localToday } from '../src/scheduling/time';
import { at, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import { dossier } from './cosmetics-fixture';
import { createTestApp, LOCATION, resetState, signUp, type TestContext } from './helpers';
import { submission } from './seller-fixture';

/**
 * K02: who may do what, as a table over every route of packages/api-client/openapi.json.
 * A stranger from another company and the specialist's and reception's own salon are in
 * isolation.spec.ts; here are the rest: nobody signed in, the wrong kind of account, the manager,
 * people of one branch against another branch of the same company, a colleague's visit, and the
 * personal things of another person. Requests are built from the document, so a new route is in.
 */

type Json = Record<string, unknown>;
type Schema = {
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  default?: unknown;
  anyOf?: Schema[];
  oneOf?: Schema[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  minItems?: number;
  minimum?: number;
  minLength?: number;
  format?: string;
  pattern?: string;
};
interface Operation {
  security?: unknown[];
  parameters?: { name: string; in: string; required?: boolean; schema?: Schema }[];
  requestBody?: { content: Record<string, { schema: Schema }> };
}
interface Route {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  key: string;
  op: Operation;
}
type Auth = { Authorization: string };
type Ids = Record<string, string>;

const DOCUMENT = JSON.parse(
  readFileSync(join(__dirname, '../../../packages/api-client/openapi.json'), 'utf8'),
) as { paths: Record<string, Record<string, Operation>> };
const ROUTES: Route[] = Object.entries(DOCUMENT.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, op]) => ({
    method: method as Route['method'],
    path,
    key: `${method.toUpperCase()} ${path}`,
    op,
  })),
);
const ORG = '/v1/organizations/{orgId}';
const LOC = `${ORG}/locations/{locationId}`;
const NOBODY = '01900000-0000-7000-8000-000000000000';
const TODAY = localToday(Date.now(), 'Europe/Warsaw');

let ctx: TestContext;
let salon: Salon;
let jpeg: Buffer;
let png: Buffer;

beforeAll(async () => {
  // Nothing here may leave the machine, whatever a route would like to ask another service.
  vi.stubGlobal('fetch', () => Promise.reject(new Error('no network in this test')));
  ctx = await createTestApp();
  const image = sharp({ create: { width: 10, height: 10, channels: 3, background: 'red' } });
  jpeg = await image.clone().jpeg().toBuffer();
  png = await image.clone().png().toBuffer();
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await ctx.app.close();
});

/** The smallest value the document accepts; ids come from `ids` by the name of the field. */
function sample(schema: Schema, name: string, ids: Ids): unknown {
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[0];
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants) return sample(variants.find((v) => v.type !== 'null') ?? variants[0]!, name, ids);
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  switch (type) {
    case 'object':
      return Object.fromEntries(
        (schema.required ?? []).map((key) => [key, sample(schema.properties![key]!, key, ids)]),
      );
    case 'array':
      return Array.from({ length: schema.minItems ?? 0 }, () =>
        sample(schema.items!, name.replace(/s$/, ''), ids),
      );
    case 'boolean':
      return false;
    case 'integer':
    case 'number':
      return Math.max(schema.minimum ?? 1, name === 'version' ? 0 : 1);
    case 'null':
      return null;
  }
  const { format, pattern = '' } = schema;
  if (format === 'uuid') return ids[name] ?? NOBODY;
  if (format === 'date' || name === 'date') return TODAY;
  if (ids[name]) return ids[name];
  if (format === 'date-time')
    return at(dayAhead(5), name === 'end' || name === 'windowTo' ? 16 : 15);
  if (format === 'uri') return 'https://example.invalid/x';
  if (name === 'email' || name === 'contactEmail') return 'someone@example.invalid';
  if (/phone/i.test(name)) return '+48600700800';
  if (pattern.includes('T\\d{2}')) return `${addDays(TODAY, 5)}T${name === 'end' ? '12' : '10'}:00`;
  if (name === 'start' || name === 'end') return name === 'end' ? '12:00' : '10:00';
  if (pattern === '^\\d{6}$') return '123456';
  if (pattern === '^[A-Z]{2}$') return 'PL';
  if (pattern === '^[A-Z]{3}$') return 'PLN';
  if (pattern.includes('a-z0-9')) return 'barber';
  return 'x'.repeat(Math.max(schema.minLength ?? 1, 1));
}

/** Where the document cannot say what the rules between the fields are. */
function body(route: Route, ids: Ids): string | object | undefined {
  const content = route.op.requestBody?.content;
  if (!content) return undefined;
  const schema = content['application/json']?.schema;
  if (!schema) return content['text/csv'] ? 'name;price\nx;1' : content['image/png'] ? png : jpeg;
  const end = (s: string) => route.path.endsWith(s);
  const made = sample(schema, '', ids) as Json;
  if (end('/locations')) return LOCATION;
  if (end('/offers/{productId}/compliance'))
    return { country: 'PL', lotId: NOBODY, version: 0, dossier };
  if (end('/sellers/{sellerId}/profile')) return submission;
  if (end('/sellers')) return { name: 'Shop', locationIds: [ids.locationId] };
  if (end('/invitations')) return { ...made, role: 'staff', locationIds: [ids.locationId] };
  if (end('/appointments'))
    return { ...made, customer: { name: 'Jan', phone: '+48600700800' }, allowOutsideHours: true };
  return { ...made, ...EXTRA[route.key] };
}
const PROMO = { code: 'OTHER', percent: 10, amountGrosze: null, serviceIds: [], validUntil: null };
const REWARD = { name: 'Other', kind: 'discount_percent', discountPercent: 10, cost: 2 };
const EXTRA: Record<string, Json> = {
  [`PATCH ${ORG}`]: { name: 'Other' },
  [`PATCH ${LOC}`]: { name: 'Other' },
  [`PATCH ${LOC}/services/{serviceId}`]: { name: 'Other' },
  [`PATCH ${LOC}/staff/{staffId}`]: { displayName: 'Other' },
  [`PATCH ${LOC}/products/{productId}`]: { priceGrosze: 1 },
  [`PATCH ${LOC}/time-blocks/{blockId}`]: { reason: 'Other' },
  [`PATCH ${LOC}/service-categories/{serviceCategoryId}`]: { name: 'Other' },
  [`PATCH ${LOC}/gift-vouchers/{voucherId}`]: { recipient: 'Other' },
  [`PATCH ${LOC}/shop/catalog/{cardId}`]: { name: 'Other' },
  [`PATCH ${ORG}/staff-categories/{categoryId}`]: { name: 'Other' },
  [`PATCH ${ORG}/customers/{customerId}`]: { name: 'Other' },
  'PATCH /v1/client/me': { name: 'Other' },
  [`POST ${LOC}/promo-codes`]: PROMO,
  [`POST ${ORG}/loyalty/rewards`]: REWARD,
  [`PUT ${ORG}/loyalty/rewards/{rewardId}`]: REWARD,
  [`PUT ${LOC}/promo-codes/{promoId}`]: { ...PROMO, version: 1 },
  [`POST ${LOC}/shop/integrations/base/import`]: { items: [{ externalId: '1' }] },
  [`POST ${LOC}/appointments/{appointmentId}/coupons`]: { couponId: NOBODY },
  [`PUT ${LOC}/reports/settlement`]: { snapshot: '0'.repeat(64) },
  [`PUT ${LOC}/reports/plan-settings`]: {
    version: 0,
    from: '2100-01-01',
    fullDayMinutes: 480,
    amountGrosze: 1,
    staff: [],
    staffSeesOwn: false,
    staffSeesAll: false,
  },
  [`PUT ${LOC}/reports/till-close`]: { countedCashGrosze: 1000 },
  [`PUT ${LOC}/reports/commissions/{staffId}`]: { commissionPercent: 99 },
};

function send(route: Route, ids: Ids, auth?: Auth) {
  const url = route.path.replace(/\{(\w+)\}/g, (_, name: string) => ids[name] ?? NOBODY);
  const query: Record<string, string> = {};
  const request = ctx.http()[route.method](url);
  for (const p of route.op.parameters ?? []) {
    if (p.in === 'query' && p.required) {
      query[p.name] =
        p.name === 'from' || p.name === 'to' || p.name === 'date'
          ? TODAY
          : p.name === 'month'
            ? TODAY.slice(0, 7)
            : p.name === 'start'
              ? `${TODAY}T10:00:00Z`
              : String(sample(p.schema ?? {}, p.name, ids));
    }
    if (p.in === 'header' && p.required) request.set(p.name, 'k02-request-key');
  }
  request.query(query);
  if (auth) request.set(auth);
  const data = body(route, ids);
  if (data === undefined) return request;
  if (Buffer.isBuffer(data)) request.set('Content-Type', data === png ? 'image/png' : 'image/jpeg');
  if (typeof data === 'string') request.set('Content-Type', 'text/csv');
  return request.send(data);
}

/** Calls the routes one after another: { "GET /v1/…": 404 }. */
async function answers(routes: Route[], ids: Ids, auth?: Auth) {
  const result: Record<string, number> = {};
  for (const route of routes) {
    ctx.app.get(RateLimiterService).reset();
    result[route.key] = (await send(route, ids, auth)).status;
  }
  return result;
}
const outside = (result: Record<string, number>, ...allowed: number[]) =>
  Object.entries(result)
    .filter(([, status]) => !allowed.includes(status))
    .map(([key, status]) => `${status} ${key}`);

/** A fingerprint of every table: a refused request must leave all of them as they were. */
async function everything() {
  const tables = await ctx.prisma.$queryRaw<{ name: string }[]>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      AND table_name NOT IN ('_prisma_migrations', 'idempotency_key')`;
  const sums: Record<string, string> = {};
  for (const { name } of tables) {
    const [row] = await ctx.prisma.$queryRawUnsafe<{ sum: string }[]>(
      `SELECT count(*) || ' ' || coalesce(md5(string_agg(t::text, '|' ORDER BY t::text)), '') AS sum FROM "${name}" t`,
    );
    sums[name] = row!.sum;
  }
  return sums;
}

async function clientSignIn(email: string): Promise<Auth> {
  ctx.app.get(RateLimiterService).reset();
  await ctx.http().post('/v1/client/auth/code').send({ email }).expect(202);
  const code = ctx.mail.lastTo(email)!.text.match(/\b\d{6}\b/)![0];
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}

/** One of everything a route can name, in this location. */
async function fill(orgId: string, locationId: string, tag: string): Promise<Ids> {
  const { prisma } = ctx;
  const base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const post = async (path: string, data: object) => {
    const res = await ctx.http().post(path).set(salon.owner.auth).send(data);
    expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(201);
    return res.body;
  };
  const serviceCategory = await post(`${base}/service-categories`, { name: `Kategoria ${tag}` });
  const service = await post(`${base}/services`, {
    name: `Usługa ${tag}`,
    durationMinutes: 30,
    priceGrosze: 6000,
    categoryId: serviceCategory.id,
  });
  const staff = await post(`${base}/staff`, {
    displayName: `Ola ${tag}`,
    serviceIds: [service.id],
  });
  const timeOff = await post(`${base}/staff/${staff.id}/time-off`, {
    start: `${addDays(TODAY, 30)}T00:00`,
    end: `${addDays(TODAY, 31)}T00:00`,
  });
  const visit = await post(`${base}/appointments`, {
    serviceId: service.id,
    staffId: staff.id,
    start: at(dayAhead(6), 12),
    customer: {
      name: `Klient ${tag}`,
      phone: `+4860010020${tag.length}`,
      email: `${tag}@example.invalid`,
    },
    allowOutsideHours: true,
  });
  const block = (from: number) => ({
    staffId: staff.id,
    start: at(dayAhead(8), from),
    end: at(dayAhead(8), from + 1),
  });
  const blocked = await post(`${base}/time-blocks`, block(9));
  const series = await post(`${base}/time-blocks/series`, { ...block(13), weeks: 2 });
  const category = await post(`/v1/organizations/${orgId}/staff-categories`, {
    name: `Senior ${tag}`,
    permissions: {},
  });
  const invitation = await post(`/v1/organizations/${orgId}/invitations`, {
    email: `invited-${tag}@example.invalid`,
    role: 'staff',
    locationIds: [locationId],
  });
  const user = await prisma.user.create({
    data: { email: `member-${tag}@example.invalid`, passwordHash: 'not-used', name: 'Member' },
  });
  const membership = await prisma.membership.create({
    data: {
      userId: user.id,
      organizationId: orgId,
      role: 'staff',
      locations: { create: { locationId } },
    },
  });
  const picture = await ctx
    .http()
    .post(`${base}/photos`)
    .set(salon.owner.auth)
    .set('Content-Type', 'image/png')
    .send(png)
    .expect(201);
  const inLocation = { locationId };
  const drink = await prisma.locationDrink.create({
    data: { ...inLocation, name: 'Cola', position: 0 },
  });
  const entry = await prisma.waitlistEntry.create({
    data: {
      ...inLocation,
      serviceId: service.id,
      date: new Date(`${addDays(TODAY, 9)}T00:00:00Z`),
      name: 'Czeka',
      email: `waits-${tag}@example.invalid`,
      tokenHash: `k02-${tag}`,
    },
  });
  const review = await prisma.visitReview.create({
    data: { ...inLocation, appointmentId: visit.id, staffId: staff.id, rating: 5, text: 'Super' },
  });
  const movement = await prisma.tillMovement.create({
    data: {
      ...inLocation,
      date: new Date(`${TODAY}T00:00:00Z`),
      kind: 'out',
      amountGrosze: 1000,
      note: 'x',
      createdByName: 'Olga',
    },
  });
  const card = await prisma.catalogProduct.create({
    data: { name: `Pomada ${tag}`, createdByLocationId: locationId },
  });
  const product = await prisma.product.create({
    data: {
      ...inLocation,
      name: `Pomada ${tag}`,
      priceGrosze: 4500,
      stockQuantity: 9,
      catalogProductId: card.id,
      inSalonShop: true,
    },
  });
  const line = { productId: product.id, name: product.name, quantity: 1, unitPriceGrosze: 4500 };
  const sale = await prisma.productSale.create({
    data: { ...inLocation, appointmentId: visit.id, ...line },
  });
  const reservation = await prisma.productReservation.create({
    data: { ...inLocation, appointmentId: visit.id, ...line },
  });
  const voucher = await prisma.giftVoucher.create({
    data: {
      ...inLocation,
      code: `K02${tag.toUpperCase()}X`,
      amountGrosze: 10000,
      balanceGrosze: 8000,
    },
  });
  const use = await prisma.giftVoucherUse.create({
    data: { voucherId: voucher.id, amountGrosze: 2000 },
  });
  const order = await prisma.shopOrder.create({
    data: {
      ...inLocation,
      tokenHash: `k02-${tag}`,
      name: 'Jan',
      email: `${tag}@example.invalid`,
      phone: '+48600100200',
      street: 'Polna 2',
      postalCode: '00-001',
      city: 'Warszawa',
      locale: 'pl',
      currency: 'PLN',
      shippingGrosze: 1000,
      totalGrosze: 5500,
      items: { create: line },
    },
  });
  // Another table under the same name of the parameter, so the same id.
  await prisma.giftVoucherOrder.create({
    data: {
      ...inLocation,
      id: order.id,
      number: 4000 + tag.length,
      amountGrosze: 10000,
      buyerName: 'Jan',
      gift: false,
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  const promo = await prisma.promoCode.create({
    data: { ...inLocation, code: `K02${tag.toUpperCase()}`, percent: 20, serviceIds: [] },
  });
  const feed = await prisma.shopFeedUpload.create({
    data: {
      ...inLocation,
      format: 'csv',
      rows: [{ key: 'A', name: 'x', price: 1, currency: null }],
    },
  });
  const returned = await prisma.shopReturn.create({
    data: {
      orderId: order.id,
      requestId: crypto.randomUUID(),
      kind: 'damaged',
      photos: { create: { slot: 1, contentType: 'image/png', data: Buffer.from('x') } },
    },
  });
  return {
    orgId,
    locationId,
    date: addDays(TODAY, 10),
    serviceId: service.id,
    serviceCategoryId: serviceCategory.id,
    staffId: staff.id,
    timeOffId: timeOff.id,
    appointmentId: visit.id,
    customerId: visit.customer.id,
    blockId: blocked.id,
    seriesId: series.seriesId,
    categoryId: category.id,
    invitationId: invitation.id,
    membershipId: membership.id,
    photoId: picture.body.id,
    drinkId: drink.id,
    entryId: entry.id,
    reviewId: review.id,
    movementId: movement.id,
    cardId: card.id,
    productId: product.id,
    saleId: sale.id,
    reservationId: reservation.id,
    voucherId: voucher.id,
    useId: use.id,
    code: voucher.code,
    orderId: order.id,
    returnId: returned.id,
    slot: '1',
    promoId: promo.id,
    feedId: feed.id,
  };
}

describe('the door: no account, or an account of the other kind', () => {
  let client: Auth;
  beforeAll(async () => {
    await resetState(ctx);
    salon = await setUpSalon(ctx);
    client = await clientSignIn('ola.k02@example.invalid');
  });

  /** Reviewed 01.01.2027: open on purpose – booking by a link, signing in, the health check. */
  const OPEN =
    /^\S+ \/v1\/(public\/|auth\/|health$|client\/auth\/(code|verify)$|client\/market\/countries$)|^GET \/v1\/invitations\/\{token\}$/;
  /** Under an open address, but for the signed-in person. */
  const closed = () => ROUTES.filter((r) => r.op.security?.length);

  it('the document marks nothing else as open', () => {
    expect(ROUTES.length).toBeGreaterThan(350);
    expect(ROUTES.filter((r) => !r.op.security?.length && !OPEN.test(r.key))).toEqual([]);
  });

  it('every other route asks to sign in, with no session and with a made-up one', async () => {
    const before = await everything();
    expect(outside(await answers(closed(), {}), 401)).toEqual([]);
    const fake = { Authorization: 'Bearer not-a-session' };
    expect(outside(await answers(closed(), {}, fake), 401)).toEqual([]);
    expect(await everything()).toEqual(before);
  });

  it('so do the routes left out of the document', async () => {
    const known = new Set(ROUTES.map((r) => r.key));
    const hidden: Route[] = [];
    for (const { metatype } of ctx.app.get(DiscoveryService).getControllers()) {
      if (!metatype) continue;
      const base = String(Reflect.getMetadata('path', metatype) ?? '');
      const proto = metatype.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name];
        if (typeof handler !== 'function' || name === 'constructor') continue;
        const verb = Reflect.getMetadata('method', handler) as RequestMethod | undefined;
        const sub = Reflect.getMetadata('path', handler) as string | string[] | undefined;
        if (verb === undefined || sub === undefined) continue;
        for (const s of [sub].flat()) {
          const path = `/v1/${base}/${s}`
            .replace(/\/+/g, '/')
            .replace(/\/$/, '')
            .replace(/:(\w+)/g, '{$1}');
          const key = `${RequestMethod[verb]} ${path}`;
          if (!known.has(key)) {
            hidden.push({ method: key.split(' ')[0]!.toLowerCase() as 'get', path, key, op: {} });
          }
        }
      }
    }
    expect(hidden.length).toBeGreaterThan(5);
    const secret = hidden.filter((r) => !r.path.startsWith('/v1/public/'));
    expect(outside(await answers(secret, {}), 401)).toEqual([]);
    // The one open route: a pickup changed by the secret of its own link.
    expect(hidden.filter((r) => !secret.includes(r)).map((r) => r.key)).toEqual([
      'PATCH /v1/public/shop/pickups/{orderId}',
    ]);
    // The platform's own pages are closed to the owner of a salon as well.
    const admin = [...hidden, ...ROUTES].filter((r) => r.path.startsWith('/v1/admin/'));
    expect(outside(await answers(admin, {}, salon.owner.auth), 403, 404)).toEqual([]);
  });

  it('a client is nobody in the salon, and the owner is nobody in the client app', async () => {
    const before = await everything();
    const ids = { orgId: salon.orgId, locationId: salon.locationId, slug: salon.slug };
    const forClients = (r: Route) => r.path.startsWith('/v1/client/');
    const salons = closed().filter((r) => !forClients(r));
    expect(outside(await answers(salons, ids, client), 401)).toEqual([]);
    const own = closed().filter(forClients);
    expect(outside(await answers(own, ids, salon.owner.auth), 401)).toEqual([]);
    expect(await everything()).toEqual(before);
  });
});

describe('inside one company', () => {
  let here: Ids;
  let there: Ids;
  let reception: Auth;

  beforeAll(async () => {
    await resetState(ctx);
    salon = await setUpSalon(ctx);
    const branch = await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/locations`)
      .set(salon.owner.auth)
      .send({ ...LOCATION, name: 'Barber Wola' })
      .expect(201);
    here = await fill(salon.orgId, salon.locationId, 'tu');
    there = await fill(salon.orgId, branch.body.id, 'tam');
    const user = await signUp(ctx, 'reception@example.com', 'Rita');
    await ctx.prisma.membership.create({
      data: {
        userId: user.userId,
        organizationId: salon.orgId,
        role: 'staff',
        staffAccess: 'reception',
        locations: { create: { locationId: salon.locationId } },
      },
    });
    reception = user.auth;
    await ctx.prisma.membershipLocation.createMany({
      data: {
        locationId: salon.locationId,
        membershipId: (
          await ctx.prisma.membership.findFirstOrThrow({ where: { userId: salon.kasia.userId } })
        ).id,
      },
    });
  });

  const inCompany = ROUTES.filter((r) => r.path.startsWith(ORG) && !r.path.includes('{sellerId}'));
  /** Names a thing that belongs to one location (rewards, coupons and groups are the company's). */
  const OF_A_LOCATION =
    /\{(serviceId|serviceCategoryId|staffId|timeOffId|appointmentId|blockId|seriesId|photoId|drinkId|entryId|reviewId|movementId|productId|saleId|reservationId|voucherId|useId|code|orderId|promoId|feedId|customerId|invitationId|membershipId)\}/;

  /**
   * The bonus program and its balances are the company's, and a manager works with all of them, also
   * with a client who never came to their branch (as of 01.01.2027; the client's card is closed).
   */
  const OF_THE_COMPANY = /\/loyalty\/accounts\/\{customerId\}/;

  for (const who of ['manager', 'reception', 'specialist'] as const) {
    it(`${who}: another branch of the company is closed, and so are its things`, async () => {
      const auth =
        who === 'manager' ? salon.manager.auth : who === 'reception' ? reception : salon.kasia.auth;
      const before = await everything();
      const branch = inCompany.filter((r) => r.path.includes('{locationId}'));
      expect(branch.length).toBeGreaterThan(150);
      expect(outside(await answers(branch, there, auth), 403, 404)).toEqual([]);
      // The address of one's own branch with a thing of the other one.
      const mixed = { ...there, locationId: here.locationId! };
      const things = inCompany.filter(
        (r) => OF_A_LOCATION.test(r.path) && !(who === 'manager' && OF_THE_COMPANY.test(r.path)),
      );
      expect(things.length).toBeGreaterThan(80);
      expect(outside(await answers(things, mixed, auth), 403, 404)).toEqual([]);
      expect(await everything()).toEqual(before);
    });
  }

  it('no list or report of one branch names anything of the other', async () => {
    // Groups of permissions are the company's, the product catalogue is everybody's; the date and the photo number are plain values.
    const shared = ['orgId', 'categoryId', 'cardId', 'date', 'slot'];
    const foreign = Object.entries(there).filter(([name]) => !shared.includes(name));
    const leaks: string[] = [];
    for (const auth of [salon.manager.auth, reception, salon.kasia.auth]) {
      for (const route of inCompany.filter((r) => r.method === 'get')) {
        const res = await send(route, here, auth);
        const text = res.text ?? '';
        for (const [name, id] of foreign) {
          if (text.includes(id)) leaks.push(`${route.key} ${name}`);
        }
      }
    }
    expect(leaks).toEqual([]);
  });

  it("a specialist only looks at a colleague's visit: nothing on it can be changed", async () => {
    const before = await everything();
    const writes = inCompany.filter(
      (r) => r.method !== 'get' && r.path.includes('/appointments/{appointmentId}/'),
    );
    expect(writes.length).toBeGreaterThan(18);
    expect(outside(await answers(writes, here, salon.kasia.auth), 403, 404)).toEqual([]);
    // Through the side doors: a voucher for that visit, a visit or a block in her column.
    const { appointmentId, staffId, serviceId } = here;
    for (const [path, data] of [
      [`/gift-vouchers/${here.voucherId}/redeem`, { amountGrosze: 1000, appointmentId }],
      [
        '/appointments',
        {
          staffId,
          serviceId,
          start: at(dayAhead(4), 12),
          customer: { name: 'Jan', phone: '+48600700800' },
        },
      ],
      ['/time-blocks', { staffId, start: at(dayAhead(4), 9), end: at(dayAhead(4), 10) }],
    ] as const) {
      const res = await ctx
        .http()
        .post(salon.base + path)
        .set(salon.kasia.auth)
        .send(data);
      expect([403, 404], `${res.status} ${path}`).toContain(res.status);
    }
    expect(await everything()).toEqual(before);
  });

  /** Reviewed 01.01.2027 against the route descriptions. A change here is the owner's decision. */
  const OWNER_ONLY = [
    `DELETE ${ORG}/members/{membershipId}`,
    `DELETE ${ORG}/staff-categories/{categoryId}`,
    `GET ${ORG}/audit-log`,
    `GET ${LOC}/platform-access`,
    `POST ${LOC}/platform-access/{stopId}/reply`,
    `GET ${ORG}/audit-log/customer-views`,
    `GET ${ORG}/customers/export.csv`,
    `GET ${ORG}/customers/{customerId}/export`,
    // The evening report: a manager only after the owner's permission (daily report spec).
    `GET ${LOC}/daily-report`,
    `GET ${LOC}/daily-report/settings`,
    `GET ${LOC}/reports/day-net`,
    `GET ${LOC}/reports/plan-settings`,
    `GET ${LOC}/reports/sales-tax-settings`,
    `GET ${LOC}/reports/vat-settings`,
    `PATCH ${ORG}`,
    `PATCH ${LOC}/appointments/{appointmentId}/products/{saleId}`,
    `PATCH ${LOC}/reports/commissions`,
    `PATCH ${ORG}/staff-categories/{categoryId}`,
    `POST ${ORG}/customers/{customerId}/anonymize`,
    `POST ${ORG}/locations`,
    `POST ${ORG}/sellers`,
    `POST ${ORG}/staff-categories`,
    `PUT ${LOC}/daily-report/settings`,
    `PUT ${LOC}/gift-voucher-settings`,
    `PUT ${LOC}/invib/settings`,
    `PUT ${LOC}/reports/commissions/{staffId}`,
    `PUT ${LOC}/reports/plan-settings`,
    `PUT ${LOC}/reports/sales-tax-settings`,
    `PUT ${LOC}/reports/vat-settings`,
  ];
  /** Refused to everybody while the salon does not settle shifts (settlement.spec.ts). */
  const SWITCHED_OFF = [
    `PUT ${LOC}/reports/settlement`,
    `PUT ${LOC}/reports/settlement/reminder`,
    // The specialist of this salon is its owner, whose work nobody ends (n08-leaving.spec.ts).
    `GET ${LOC}/staff/{staffId}/leaving`,
    `POST ${LOC}/staff/{staffId}/leaving`,
    `POST ${LOC}/staff/{staffId}/leaving/appointments/{appointmentId}/transfer`,
  ];
  /** The data is refused only after the rights were checked: 400 here is "may, but not this". */
  const LATER = [
    `GET ${LOC}/appointments/price`,
    `POST ${LOC}/appointments`,
    `POST ${LOC}/appointments/{appointmentId}/reschedule`,
    `PUT ${LOC}/service-categories/order`,
    `PUT ${LOC}/services/order`,
    `PUT ${LOC}/staff/order`,
  ];
  const having = (result: Record<string, number>, status: number) =>
    Object.keys(result)
      .filter((key) => result[key] === status)
      .sort();

  it('the manager runs the branch, but the owner’s things are the owner’s', async () => {
    const result = await answers(inCompany, here, salon.manager.auth);
    expect(having(result, 403)).toEqual([...OWNER_ONLY, ...SWITCHED_OFF].sort());
    // Any other body the server did not take would say nothing about the rights.
    expect(having(result, 400).filter((key) => !LATER.includes(key))).toEqual([]);
    expect(having(result, 500)).toEqual([]);
  });

  it('the owner is refused nothing in any branch', async () => {
    const result = await answers(inCompany, there, salon.owner.auth);
    expect(having(result, 403)).toEqual([...SWITCHED_OFF].sort());
    expect(having(result, 400).filter((key) => !LATER.includes(key))).toEqual([]);
    expect(having(result, 500)).toEqual([]);
  });
});

describe('personal things of another person', () => {
  beforeEach(async () => {
    await resetState(ctx);
    salon = await setUpSalon(ctx);
  });

  it('sessions, notifications and an invitation of a colleague', async () => {
    const mine = await ctx.http().get('/v1/me/sessions').set(salon.owner.auth).expect(200);
    const list = mine.body.sessions ?? mine.body;
    expect(list.length).toBeGreaterThan(0);
    const before = await everything();
    for (const { id } of list) {
      const res = await ctx.http().delete(`/v1/me/sessions/${id}`).set(salon.kasia.auth);
      expect(res.status).toBe(404);
    }
    expect(await everything()).toEqual(before);
    await ctx.http().get('/v1/me').set(salon.owner.auth).expect(200);

    await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/invitations`)
      .set(salon.owner.auth)
      .send({
        email: 'invited@example.com',
        role: 'manager',
        locationIds: [salon.locationId],
      })
      .expect(201);
    const token = ctx.mail.lastTo('invited@example.com')!.text.match(/\/invite\/([\w-]+)/);
    const invited = await everything();
    const stolen = await ctx
      .http()
      .post(`/v1/invitations/${token![1]}/accept`)
      .set(salon.kasia.auth);
    expect(stolen.status).toBeGreaterThanOrEqual(400);
    expect(stolen.status).toBeLessThan(500);
    expect(await everything()).toEqual(invited);
  });

  it('a place in the queue, an ordered voucher, a booking being made', async () => {
    const ids = await fill(salon.orgId, salon.locationId, 'tu');
    const [ola, ewa] = [
      await clientSignIn('ola.k02@example.invalid'),
      await clientSignIn('ewa.k02@example.invalid'),
    ];
    const person = await ctx.prisma.person.findFirstOrThrow({
      where: { email: 'ola.k02@example.invalid' },
    });
    await ctx.prisma.giftVoucherOrder.update({
      where: { id: ids.orderId },
      data: { personId: person.id },
    });
    await ctx.prisma.waitlistEntry.update({
      where: { id: ids.entryId },
      data: { email: 'ola.k02@example.invalid' },
    });
    const hold = await ctx
      .http()
      .post(`/v1/public/locations/${salon.slug}/holds`)
      .send({ serviceId: salon.serviceId, staffId: salon.staffId, start: at(dayAhead(5), 9) })
      .expect(201);
    const before = await everything();
    const call = { ...ids, id: ids.entryId!, holdId: hold.body.holdId, slug: salon.slug };
    const routes = ROUTES.filter((r) =>
      /^\/v1\/client\/(waitlist\/\{id\}|gift-voucher-orders\/\{orderId\}|holds\/\{holdId\})/.test(
        r.path,
      ),
    );
    expect(routes.length).toBeGreaterThan(6);
    const result = await answers(routes, call, ewa);
    expect(outside(result, 403, 404), JSON.stringify(result)).toEqual([]);
    expect(await everything()).toEqual(before);
    for (const path of ['/waitlist', '/gift-vouchers', '/appointments', '/shop/orders']) {
      const theirs = await ctx.http().get(`/v1/client${path}`).set(ewa).expect(200);
      expect(JSON.stringify(theirs.body)).not.toContain(ids.entryId);
      expect(JSON.stringify(theirs.body)).not.toContain(ids.orderId);
    }
    await ctx
      .http()
      .post(`/v1/client/gift-voucher-orders/${ids.orderId}/cancel`)
      .set(ola)
      .send({})
      .expect(200);
  });
});
