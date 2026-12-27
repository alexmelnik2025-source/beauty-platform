import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sampleImage } from './profile-image';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  expectError,
  createTestApp,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Task 10d, part 3: the client picks one of their coupons for an upcoming visit in "My visits". */

const TZ = 'Europe/Warsaw';
const ANNA = 'anna.client@example.com';
const BOB = 'bob.client@example.com';

const PROGRAM = {
  enabled: true,
  mode: 'points',
  stampsPerVisit: 1,
  pointsPerUnit: 10,
  spendUnitGrosze: 10_000,
  minSpendGrosze: 0,
  pointsValidityDays: null,
  maxDiscountPercent: 50,
  allowStacking: false,
  marketplaceEnabled: false,
} as const;

interface Salon {
  owner: SignedInUser;
  orgId: string;
  base: string;
  slug: string;
  haircutId: string;
  beardId: string;
  staffId: string;
}

let ctx: TestContext;
let hour = 9;

function expectShape(name: string, body: unknown): void {
  const result = registeredResponseSchema(name).safeParse(body);
  expect(result.error?.issues ?? [], `response does not match ${name}`).toEqual([]);
}

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  hour = 9;
});

// ── Helpers ───────────────────────────────────────────

async function setupSalon(ownerEmail: string, name: string, online = true): Promise<Salon> {
  const owner = await signUp(ctx, ownerEmail);
  const { orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, name);
  const base = `/v1/organizations/${orgId}/locations/${locationId}`;
  const service = (serviceName: string, priceGrosze: number) =>
    ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: serviceName, durationMinutes: 30, priceGrosze })
      .expect(201);
  const haircutId = (await service('Strzyżenie', 8000)).body.id as string;
  const beardId = (await service('Broda', 4000)).body.id as string;
  const staff = await ctx
    .http()
    .post(`${base}/staff`)
    .set(owner.auth)
    .send({ displayName: 'Kasia', serviceIds: [haircutId, beardId] })
    .expect(201);
  if (online) {
    const loc = await ctx.http().get(base).set(owner.auth).expect(200);
    await ctx
      .http()
      .patch(base)
      .set(owner.auth)
      .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
      .expect(200);
  }
  return { owner, orgId, base, slug, haircutId, beardId, staffId: staff.body.id };
}

const loyaltyUrl = (salon: Salon) => `/v1/organizations/${salon.orgId}/loyalty`;

async function saveProgram(salon: Salon, settings: object): Promise<void> {
  const current = await ctx
    .http()
    .get(`${loyaltyUrl(salon)}/program`)
    .set(salon.owner.auth);
  await ctx
    .http()
    .put(`${loyaltyUrl(salon)}/program`)
    .set(salon.owner.auth)
    .send({ ...PROGRAM, ...settings, version: current.body.version })
    .expect(200);
}

async function addReward(salon: Salon, body: object): Promise<string> {
  const res = await ctx
    .http()
    .post(`${loyaltyUrl(salon)}/rewards`)
    .set(salon.owner.auth)
    .send(body)
    .expect(201);
  return res.body.id as string;
}

const adjust = (salon: Salon, customerId: string, points: number) =>
  ctx
    .http()
    .post(`${loyaltyUrl(salon)}/accounts/${customerId}/adjustments`)
    .set(salon.owner.auth)
    .send({ points, reason: 'Secret staff note about the client' })
    .expect(201);

const redeem = (salon: Salon, customerId: string, rewardId: string) =>
  ctx
    .http()
    .post(`${loyaltyUrl(salon)}/accounts/${customerId}/redemptions`)
    .set(salon.owner.auth)
    .send({ rewardId })
    .expect(201);

function lastCode(email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error(`no code sent to ${email}`);
  return match[1];
}

async function signIn(email: string): Promise<{ Authorization: string }> {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code: lastCode(email), clientType: 'mobile' })
    .expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}

/** A visit booked by the salon for the client, in two days. */
async function upcoming(salon: Salon, email = ANNA): Promise<{ id: string; customerId: string }> {
  const day = addDays(localToday(Date.now(), TZ), 2);
  const start = new Date(zonedToInstant(day, hour++ * 60, TZ));
  const booked = await ctx
    .http()
    .post(`${salon.base}/appointments`)
    .set(salon.owner.auth)
    .send({
      serviceId: salon.haircutId,
      staffId: salon.staffId,
      start: start.toISOString(),
      allowOutsideHours: true,
      customer: { name: 'Anna Kowalska', phone: '+48600100200', email },
    })
    .expect(201);
  return { id: booked.body.id, customerId: booked.body.customer.id };
}

/** A coupon for the client: points from the salon, exchanged for a reward. */
async function coupon(salon: Salon, customerId: string, reward: object): Promise<string> {
  const rewardId = await addReward(salon, { cost: 10, ...reward });
  await adjust(salon, customerId, 10);
  return (await redeem(salon, customerId, rewardId)).body.id as string;
}

const visitUrl = (id: string) => `/v1/client/appointments/${id}`;

describe('coupons on my upcoming visit', () => {
  it('I pick a coupon, see the new price, take it off again', async () => {
    const salon = await setupSalon('owner@example.com', 'Barber');
    await saveProgram(salon, {});
    const visit = await upcoming(salon);
    const quarter = await coupon(salon, visit.customerId, {
      name: 'Rabat 25%',
      kind: 'discount_percent',
      discountPercent: 25,
    });
    const freeBeard = await coupon(salon, visit.customerId, {
      name: 'Broda gratis',
      kind: 'free_service',
      freeServiceId: salon.beardId,
    });
    const anna = await signIn(ANNA);

    const offer = await ctx
      .http()
      .get(`${visitUrl(visit.id)}/coupons`)
      .set(anna)
      .expect(200);
    expectShape('VisitCoupons', offer.body);
    expect(offer.body.available).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: quarter, discountGrosze: 2000, problem: null }),
        expect.objectContaining({ id: freeBeard, problem: 'NOT_FOR_SERVICE' }),
      ]),
    );

    const used = await ctx
      .http()
      .post(`${visitUrl(visit.id)}/coupons`)
      .set(anna)
      .send({ couponId: quarter })
      .expect(200);
    expectShape('ClientAppointment', used.body);
    expect(used.body).toMatchObject({
      discountGrosze: 2000,
      coupons: [{ id: quarter, name: 'Rabat 25%', discountGrosze: 2000 }],
    });
    const mine = await ctx
      .http()
      .get('/v1/client/appointments')
      .query({ scope: 'upcoming' })
      .set(anna)
      .expect(200);
    expect(mine.body.items[0]).toMatchObject({ discountGrosze: 2000 });

    // The salon sees it in the visit, done by the client.
    const salonView = await ctx
      .http()
      .get(`${salon.base}/appointments/${visit.id}`)
      .set(salon.owner.auth)
      .expect(200);
    expect(salonView.body).toMatchObject({ discountGrosze: 2000 });
    expect(salonView.body.history.at(-1)).toMatchObject({
      type: 'coupon_applied',
      actor: 'customer',
    });

    const removed = await ctx
      .http()
      .post(`${visitUrl(visit.id)}/coupons/${quarter}/remove`)
      .set(anna)
      .expect(200);
    expect(removed.body).toMatchObject({ discountGrosze: 0, coupons: [] });
  });

  it('rejects another salon’s visit, photo and coupon without changing either visit', async () => {
    const first = await setupSalon('first@example.com', 'First');
    const second = await setupSalon('second@example.com', 'Second');
    await saveProgram(second, {});
    const mine = await upcoming(first);
    const other = await upcoming(second, BOB);
    const couponId = await coupon(second, other.customerId, {
      name: 'Rabat 10%',
      kind: 'discount_percent',
      discountPercent: 10,
    });
    const visits = () => ctx.prisma.appointment.findMany({ orderBy: { id: 'asc' } });
    const before = await visits();
    const data = await sampleImage('png');
    const photo = await ctx.prisma.visitPhoto.create({
      data: {
        appointmentId: other.id,
        locationId: before.find((visit) => visit.id === other.id)!.locationId,
        contentType: 'image/png',
        sizeBytes: data.length,
        data,
      },
    });
    const anna = await signIn(ANNA);
    await ctx
      .http()
      .post(`${visitUrl(other.id)}/cancel`)
      .set(anna)
      .send({})
      .expect(404);
    await ctx
      .http()
      .delete(`${visitUrl(mine.id)}/photos/${photo.id}`)
      .set(anna)
      .expect(404);
    await ctx
      .http()
      .post(`${visitUrl(mine.id)}/coupons`)
      .set(anna)
      .send({ couponId })
      .expect(404);
    expect(await visits()).toEqual(before);
    expect(await ctx.prisma.visitPhoto.findUnique({ where: { id: photo.id } })).toEqual(photo);
    expect(await ctx.prisma.loyaltyCoupon.findUnique({ where: { id: couponId } })).toMatchObject({
      status: 'active',
      usedAppointmentId: null,
    });
  });

  it('cancelling my visit gives the coupon back', async () => {
    const salon = await setupSalon('owner@example.com', 'Barber');
    await saveProgram(salon, {});
    const visit = await upcoming(salon);
    const quarter = await coupon(salon, visit.customerId, {
      name: 'Rabat 25%',
      kind: 'discount_percent',
      discountPercent: 25,
    });
    const anna = await signIn(ANNA);
    await ctx
      .http()
      .post(`${visitUrl(visit.id)}/coupons`)
      .set(anna)
      .send({ couponId: quarter })
      .expect(200);
    await ctx
      .http()
      .post(`${visitUrl(visit.id)}/cancel`)
      .set(anna)
      .send({})
      .expect(200);
    const row = await ctx.prisma.loyaltyCoupon.findUniqueOrThrow({ where: { id: quarter } });
    expect(row).toMatchObject({ status: 'active', usedAppointmentId: null });
    const after = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
    expect(after.discountGrosze).toBe(0);
  });

  it('not after the salon’s deadline, and never someone else’s visit or coupon', async () => {
    const salon = await setupSalon('owner@example.com', 'Barber');
    await saveProgram(salon, {});
    const visit = await upcoming(salon);
    const quarter = await coupon(salon, visit.customerId, {
      name: 'Rabat 25%',
      kind: 'discount_percent',
      discountPercent: 25,
    });
    const bobVisit = await upcoming(salon, BOB);
    const bobsCoupon = await coupon(salon, bobVisit.customerId, {
      name: 'Rabat 10%',
      kind: 'discount_percent',
      discountPercent: 10,
    });
    const anna = await signIn(ANNA);
    const bob = await signIn(BOB);

    // Bob cannot see or change Anna's visit; Anna cannot use Bob's coupon.
    await ctx
      .http()
      .get(`${visitUrl(visit.id)}/coupons`)
      .set(bob)
      .expect(404);
    await ctx
      .http()
      .post(`${visitUrl(visit.id)}/coupons`)
      .set(bob)
      .send({ couponId: bobsCoupon })
      .expect(404);
    await ctx
      .http()
      .post(`${visitUrl(visit.id)}/coupons`)
      .set(anna)
      .send({ couponId: bobsCoupon })
      .expect(404);

    // An hour before the visit (the deadline is 2 hours): too late online.
    const soon = new Date(Date.now() + 60 * 60_000);
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: {
        startAt: soon,
        endAt: new Date(soon.getTime() + 30 * 60_000),
        blockedUntil: new Date(soon.getTime() + 30 * 60_000),
      },
    });
    expectError(
      (
        await ctx
          .http()
          .post(`${visitUrl(visit.id)}/coupons`)
          .set(anna)
          .send({ couponId: quarter })
          .expect(409)
      ).body,
      'TOO_LATE_TO_CHANGE',
    );
  });
});

it('compares personal coupons and a salon promo in either order without consuming the smaller discount', async () => {
  const salon = await setupSalon('owner@example.com', 'Barber');
  await saveProgram(salon, {});
  const visit = await upcoming(salon);
  const reward = (percent: number) =>
    coupon(salon, visit.customerId, {
      name: 'Rabat ' + percent,
      kind: 'discount_percent',
      discountPercent: percent,
    });
  const small = await reward(10);
  const big = await reward(40);
  const anna = await signIn(ANNA);
  await ctx
    .http()
    .post(salon.base + '/promo-codes')
    .set(salon.owner.auth)
    .send({ code: 'SALON', percent: 20, amountGrosze: null, serviceIds: [], validUntil: null })
    .expect(201);
  const use = (couponId: string) =>
    ctx
      .http()
      .post(visitUrl(visit.id) + '/coupons')
      .set(anna)
      .send({ couponId });
  const promo = () =>
    ctx
      .http()
      .put(visitUrl(visit.id) + '/promo-code')
      .set(anna)
      .send({ code: 'salon' });
  await use(small).expect(200);
  expect((await promo().expect(200)).body).toMatchObject({ discountGrosze: 1600, coupons: [] });
  expectError((await use(small).expect(409)).body, 'COUPON_NO_DISCOUNT');
  const result = await use(big).expect(200);
  expect(result.body.discountGrosze).toBe(3200);
  expect(result.body.promoCode).toBeUndefined();
  expectError((await promo().expect(409)).body, 'PROMO_BETTER_DISCOUNT');
});

describe('happy hours under a promo code that a personal discount replaces', () => {
  const FULL = 8000;
  const HAPPY = 6000;

  /** A visit in 25% happy hours, a 30% code and helpers for the client's own discounts. */
  async function setup(program: object = {}) {
    const salon = await setupSalon('owner@example.com', 'Barber');
    await saveProgram(salon, { maxDiscountPercent: 100, ...program });
    const send = (method: 'post' | 'put', path: string, body: object) =>
      ctx.http()[method](path).set(salon.owner.auth).send(body);
    await send('put', salon.base + '/happy-hours', {
      rules: [
        { weekdays: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '24:00', discountPercent: 25 },
      ],
    }).expect(200);
    for (const [code, percent] of [
      ['SALON', 30],
      ['MORE', 60],
    ] as const)
      await send('post', salon.base + '/promo-codes', {
        code,
        percent,
        amountGrosze: null,
        serviceIds: [],
        validUntil: null,
      }).expect(201);
    const visit = await upcoming(salon);
    // The saved happy-hours price stays with the visit whatever the salon changes later.
    await send('put', salon.base + '/happy-hours', { rules: [] }).expect(200);
    const anna = await signIn(ANNA);
    const row = () => ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
    const price = async () => {
      const a = await row();
      return a.priceGrosze - a.discountGrosze;
    };
    const reward = (percent: number) =>
      coupon(salon, visit.customerId, {
        name: 'Rabat ' + percent,
        kind: 'discount_percent',
        discountPercent: percent,
      });
    const act = async (method: 'post' | 'put', path: string, body: object = {}) => {
      const http = ctx.http();
      return http[method](visitUrl(visit.id) + path)
        .set(anna)
        .send(body)
        .expect(200);
    };
    const tier = async (path: '' | '/remove') =>
      send('post', `${salon.base}/appointments/${visit.id}/tier-discount${path}`, {
        version: (await row()).version,
      }).expect(200);
    const putTier = (discountPercent: number) =>
      send('put', `${loyaltyUrl(salon)}/tiers`, {
        basis: 'visits',
        periodDays: 365,
        tiers: [{ name: 'Gold', threshold: 0, discountPercent }],
      }).expect(200);
    return {
      salon,
      visit,
      row,
      price,
      reward,
      tier,
      putTier,
      code: (code = 'SALON') => act('put', '/promo-code', { code }),
      use: (couponId: string) => act('post', '/coupons', { couponId }),
      remove: (couponId: string) => act('post', `/coupons/${couponId}/remove`),
    };
  }
  const happyAgain = {
    priceGrosze: HAPPY,
    listPriceGrosze: FULL,
    happyHourPercent: 25,
    discountGrosze: 0,
  };

  it('come back when the better coupon is removed, also after a second round', async () => {
    const v = await setup();
    const big = await v.reward(40);
    for (let round = 0; round < 2; round++) {
      expect(await v.price()).toBe(HAPPY);
      await v.code();
      expect(await v.price()).toBe(5600);
      await v.use(big);
      expect(await v.price()).toBe(4800);
      const removed = await v.remove(big);
      expect(removed.body.service.priceGrosze).toBe(HAPPY);
      expect(removed.body.promoCode).toBeUndefined();
      expect(await v.row()).toMatchObject(happyAgain);
    }
  });

  it('survive code → coupon → better code → better coupon → nothing', async () => {
    const v = await setup();
    const big = await v.reward(40);
    const huge = await v.reward(70);
    await v.code();
    await v.use(big);
    await v.code('MORE');
    expect(await v.price()).toBe(3200);
    await v.use(huge);
    expect(await v.price()).toBe(2400);
    await v.remove(huge);
    expect(await v.row()).toMatchObject(happyAgain);
  });

  it('survive a coupon used before the code', async () => {
    const v = await setup();
    const small = await v.reward(10);
    const huge = await v.reward(70);
    await v.use(small);
    expect(await v.price()).toBe(5400);
    await v.code('MORE');
    await v.use(huge);
    await v.remove(huge);
    expect(await v.row()).toMatchObject(happyAgain);
    // The first coupon went back to the client when the code replaced it.
    await v.use(small);
    expect(await v.price()).toBe(5400);
  });

  it('come back when the better tier is removed', async () => {
    const v = await setup();
    await v.putTier(40);
    await v.code();
    await v.tier('');
    expect(await v.price()).toBe(4800);
    await v.tier('/remove');
    expect(await v.row()).toMatchObject(happyAgain);
  });

  it('win over what is left when one of two combined discounts is removed', async () => {
    const v = await setup({ allowStacking: true });
    await v.putTier(10);
    const big = await v.reward(40);
    await v.code();
    await v.use(big);
    await v.tier('');
    expect(await v.price()).toBe(4000);
    // 10% off the full price is worse than happy hours: the tier is counted on their price again.
    await v.remove(big);
    expect(await v.row()).toMatchObject({
      priceGrosze: HAPPY,
      happyHourPercent: 25,
      discountGrosze: 600,
      tierDiscountGrosze: 600,
    });
  });

  it('stay replaced while the discount that is left is still better', async () => {
    const v = await setup({ allowStacking: true });
    await v.putTier(10);
    const big = await v.reward(40);
    await v.code();
    await v.use(big);
    await v.tier('');
    await v.tier('/remove');
    expect(await v.price()).toBe(4800);
    await v.remove(big);
    expect(await v.row()).toMatchObject(happyAgain);
  });

  it('are the price of a visit the client missed, once its coupon goes back', async () => {
    const v = await setup();
    const big = await v.reward(40);
    await v.code();
    await v.use(big);
    const endAt = new Date(Date.now() - 60_000);
    const missed = await ctx.prisma.appointment.update({
      where: { id: v.visit.id },
      data: { startAt: new Date(endAt.getTime() - 30 * 60_000), endAt, blockedUntil: endAt },
    });
    await ctx
      .http()
      .post(`${v.salon.base}/appointments/${missed.id}/status`)
      .set(v.salon.owner.auth)
      .send({ status: 'no_show', version: missed.version })
      .expect(200);
    expect(await v.row()).toMatchObject(happyAgain);
  });

  it('do not appear on a visit that never had them', async () => {
    const v = await setup();
    const plain = await upcoming(v.salon);
    const big = await v.reward(40);
    const anna = await signIn(ANNA);
    const act = (method: 'post' | 'put', path: string, body: object) => {
      const http = ctx.http();
      return http[method](visitUrl(plain.id) + path)
        .set(anna)
        .send(body)
        .expect(200);
    };
    await act('put', '/promo-code', { code: 'SALON' });
    await act('post', '/coupons', { couponId: big });
    await act('post', `/coupons/${big}/remove`, {});
    expect(
      await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: plain.id } }),
    ).toMatchObject({
      priceGrosze: FULL,
      listPriceGrosze: null,
      happyHourPercent: null,
      discountGrosze: 0,
    });
  });
});

describe('services added while paying for a visit booked in happy hours', () => {
  const FULL = 8000;
  const HAPPY = 6000;
  const TAKEN_OFF = FULL - HAPPY;

  /** A visit in 25% happy hours; `came` moves it to the past, `pay` adds services to the bill. */
  async function setup() {
    const salon = await setupSalon('owner@example.com', 'Barber');
    await saveProgram(salon, { maxDiscountPercent: 100 });
    const send = (method: 'post' | 'put', path: string, body: object) =>
      ctx.http()[method](path).set(salon.owner.auth).send(body);
    await send('put', salon.base + '/happy-hours', {
      rules: [
        { weekdays: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '24:00', discountPercent: 25 },
      ],
    }).expect(200);
    await send('put', `${salon.base}/reports/commissions/${salon.staffId}`, {
      commissionPercent: 50,
    }).expect(200);
    const visit = await upcoming(salon);
    const url = `${salon.base}/appointments/${visit.id}`;
    const row = () => ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } });
    const version = async () => (await row()).version;
    const today = localToday(Date.now(), TZ);
    const get = async (path: string, query: object) =>
      (
        await ctx
          .http()
          .get(salon.base + path)
          .query(query)
          .set(salon.owner.auth)
          .expect(200)
      ).body;
    return {
      salon,
      visit,
      row,
      /** Extra services of the same specialist, by price. */
      async extras(...prices: number[]) {
        const ids: string[] = [];
        for (const priceGrosze of prices) {
          const body = { name: 'Dodatek ' + priceGrosze, durationMinutes: 15, priceGrosze };
          const service = await send('post', salon.base + '/services', body).expect(201);
          ids.push(service.body.id);
          await ctx.prisma.staffService.create({
            data: { staffId: salon.staffId, serviceId: service.body.id },
          });
        }
        return ids;
      },
      async came() {
        const startAt = new Date(zonedToInstant(today, 0, TZ));
        const endAt = new Date(startAt.getTime() + 30 * 60_000);
        await ctx.prisma.appointment.update({
          where: { id: visit.id },
          data: { startAt, endAt, blockedUntil: endAt },
        });
        await send('post', url + '/status', {
          status: 'completed',
          version: await version(),
        }).expect(200);
      },
      pay: async (serviceIds: string[], totalGrosze: number, discountGrosze = 0) =>
        send('post', url + '/payment', {
          paid: true,
          version: await version(),
          checkout: { method: 'cash', serviceIds, discountGrosze, tipGrosze: 0, totalGrosze },
        }),
      unpay: async () =>
        send('post', url + '/payment', { paid: false, version: await version() }).expect(200),
      status: async (status: string) =>
        send('post', url + '/status', { status, version: await version() }).expect(200),
      report: () => get('/reports', { from: today, to: today }),
      till: () => get('/reports/till-close', { date: today }),
    };
  }
  const booked = {
    priceGrosze: HAPPY,
    listPriceGrosze: FULL,
    happyHourPercent: 25,
    discountGrosze: 0,
    paidAt: null,
    checkoutServices: null,
  };
  const kind = (report: { discounts: { kinds: { key: string }[] } }, key: string) =>
    report.discounts.kinds.find((k) => k.key === key);

  it.each([
    ['cheaper than', [TAKEN_OFF - 500]],
    ['equal to', [TAKEN_OFF]],
    ['a grosz above', [TAKEN_OFF + 1]],
    ['larger than', [TAKEN_OFF + 1500, 700]],
  ])('extras %s the discount: paid, undone and paid again', async (_name, prices) => {
    const v = await setup();
    const extras = await v.extras(...prices);
    const added = prices.reduce((sum, p) => sum + p, 0);
    const total = HAPPY + added;
    await v.came();
    for (let round = 0; round < 2; round++) {
      const paid = await v.pay(extras, total);
      expect(paid.status, paid.text).toBe(200);
      expect(paid.body).toMatchObject({ discountGrosze: 0, checkoutMethod: 'cash' });
      expect(paid.body.priceGrosze).toBe(total);
      expect(paid.body.checkoutServices).toHaveLength(prices.length);
      // The price before happy hours counts the extras too, so what they took off stays the same.
      expect(await v.row()).toMatchObject({
        priceGrosze: total,
        listPriceGrosze: FULL + added,
        happyHourPercent: 25,
      });
      const report = await v.report();
      expect(report.totals).toMatchObject({ paid: 1, revenueGrosze: total, discountGrosze: 0 });
      expect(report.staff[0]).toMatchObject({
        revenueGrosze: total,
        commissionGrosze: Math.round(total / 2),
      });
      expect(kind(report, 'happyHours')).toMatchObject({ visits: 1, grosze: TAKEN_OFF });
      expect((await v.till()).visitsCashGrosze).toBe(total);

      await v.unpay();
      expect(await v.row()).toMatchObject(booked);
      const after = await v.report();
      expect(after.totals).toMatchObject({ paid: 0, revenueGrosze: 0 });
      expect(after.discounts.totalGrosze).toBe(0);
      expect((await v.till()).visitsCashGrosze).toBe(0);
    }
  });

  it('a visit paid before extras were counted in the price without happy hours is undone correctly', async () => {
    const v = await setup();
    const extras = await v.extras(1500);
    await v.came();
    await v.pay(extras, HAPPY + 1500).then((r) => expect(r.status, r.text).toBe(200));
    await ctx.prisma.appointment.update({
      where: { id: v.visit.id },
      data: { listPriceGrosze: FULL },
    });
    await v.unpay();
    expect(await v.row()).toMatchObject(booked);
  });

  it('with a coupon and a discount given at the till; a missed visit gives all back', async () => {
    const v = await setup();
    const extras = await v.extras(3500);
    const quarter = await coupon(v.salon, v.visit.customerId, {
      name: 'Rabat 25%',
      kind: 'discount_percent',
      discountPercent: 25,
    });
    const anna = await signIn(ANNA);
    await ctx
      .http()
      .post(visitUrl(v.visit.id) + '/coupons')
      .set(anna)
      .send({ couponId: quarter })
      .expect(200);
    await v.came();
    const total = HAPPY - 1500 + 3500 - 200;
    const paid = await v.pay(extras, total, 200);
    expect(paid.status, paid.text).toBe(200);
    expect(await v.row()).toMatchObject({
      priceGrosze: HAPPY + 3500,
      listPriceGrosze: FULL + 3500,
      discountGrosze: 1700,
    });
    const report = await v.report();
    expect(report.totals.revenueGrosze).toBe(total);
    expect(kind(report, 'coupon')).toMatchObject({ grosze: 1700 });
    expect(kind(report, 'happyHours')).toMatchObject({ grosze: TAKEN_OFF });
    await v.unpay();
    expect(await v.row()).toMatchObject({ ...booked, discountGrosze: 1500 });
    expect((await v.pay(extras, total, 200)).status).toBe(200);
    // Marked as missed while paid: the payment, the extras and the coupon all come off.
    await v.status('no_show');
    expect(await v.row()).toMatchObject(booked);
  });

  it('with a promo code used instead of happy hours', async () => {
    const v = await setup();
    const extras = await v.extras(3500);
    const code = { code: 'SALON', percent: 30, amountGrosze: null, serviceIds: [] };
    await ctx
      .http()
      .post(v.salon.base + '/promo-codes')
      .set(v.salon.owner.auth)
      .send({ ...code, validUntil: null })
      .expect(201);
    const anna = await signIn(ANNA);
    await ctx
      .http()
      .put(visitUrl(v.visit.id) + '/promo-code')
      .set(anna)
      .send({ code: 'SALON' })
      .expect(200);
    await v.came();
    const before = {
      priceGrosze: FULL,
      listPriceGrosze: null,
      happyHourPercent: null,
      replacedHappyHourPercent: 25,
      discountGrosze: 2400,
    };
    for (let round = 0; round < 2; round++) {
      const paid = await v.pay(extras, FULL - 2400 + 3500);
      expect(paid.status, paid.text).toBe(200);
      expect(await v.row()).toMatchObject({ ...before, priceGrosze: FULL + 3500 });
      await v.unpay();
      expect(await v.row()).toMatchObject(before);
    }
  });
});
