import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import { referralRewardPushText } from '../src/client-push/client-push.texts';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { referralCodeText } from '../src/loyalty/referral';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * "Refer a friend" (owner 26.12.2026): the salon's switch and two numbers, a personal code per
 * client, the friend's discount on a first booking and the reward in salon bonuses once the
 * friend's visit is completed and paid.
 */

const TZ = 'Europe/Warsaw';

interface Salon {
  owner: SignedInUser;
  orgId: string;
  locationId: string;
  base: string;
  slug: string;
  serviceId: string;
  staffId: string;
}
interface Client {
  name: string;
  phone: string;
  email: string;
}
type Hold = { holdId: string; holdToken: string };
type Auth = { Authorization: string };
interface Friend {
  firstName: string | null;
  date: string;
  status: 'waiting' | 'rewarded';
  rewardGrosze: number;
}
interface Card {
  organization: { id: string };
  balance: number;
  history: { type: string; points: number; serviceName: string | null }[];
  referral: { code: string; friendPercent: number; rewardGrosze: number; friends: Friend[] } | null;
}

const client = (n: number, name: string): Client => ({
  name,
  phone: '+4860010020' + n,
  email: `client${n}@example.com`,
});
const ANNA = client(1, 'Anna Kowalska');
const MARTA = client(2, 'Marta Nowak');
const OLEG = client(3, 'Oleg Wiśniewski');

let ctx: TestContext;
let salon: Salon;
let other: Salon;
let day: string;
let anna: Auth;
let code: string;

async function open(owner: SignedInUser, base: string) {
  const serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 12000 })
      .expect(201)
  ).body.id as string;
  const staffId = (
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Marek', serviceIds: [serviceId] })
      .expect(201)
  ).body.id as string;
  await ctx
    .http()
    .put(`${base}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '08:00', end: '20:00' }],
      })),
    })
    .expect(200);
  const loc = await ctx.http().get(base).set(owner.auth).expect(200);
  await ctx
    .http()
    .patch(base)
    .set(owner.auth)
    .send({ version: loc.body.version, onlineBookingEnabled: true, ...LEGAL_TEXTS })
    .expect(200);
  return { serviceId, staffId };
}

async function setupSalon(ownerEmail: string, orgName: string): Promise<Salon> {
  const owner = await signUp(ctx, ownerEmail);
  const { orgId, locationId, slug } = await createOrgWithLocation(ctx, owner, orgName);
  const base = `/v1/organizations/${orgId}/locations/${locationId}`;
  return { owner, orgId, locationId, base, slug, ...(await open(owner, base)) };
}

const at = (hh: number) => new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();

function lastCode(email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error('no code sent');
  return match[1];
}

async function hold(hh: number, s: Salon = salon) {
  ctx.app.get(RateLimiterService).reset();
  return (
    await ctx
      .http()
      .post(`/v1/public/locations/${s.slug}/holds`)
      .send({ serviceId: s.serviceId, staffId: s.staffId, start: at(hh) })
      .expect(201)
  ).body as Hold;
}

/** A hold with the email code already sent: what is left is the confirmation itself. */
async function ready(who: Client, hh: number, s: Salon = salon) {
  const h = await hold(hh, s);
  await ctx
    .http()
    .post(`/v1/public/holds/${h.holdId}/code`)
    .send({ holdToken: h.holdToken, ...who, locale: 'pl', acceptTerms: true })
    .expect(202);
  const emailCode = lastCode(who.email);
  return (promo?: string) =>
    ctx
      .http()
      .post(`/v1/public/holds/${h.holdId}/confirm`)
      .send({
        holdToken: h.holdToken,
        code: emailCode,
        ...(promo ? { promoCode: { code: promo } } : {}),
      });
}

const book = async (who: Client, hh: number, promo?: string, s: Salon = salon) =>
  (await ready(who, hh, s))(promo);

const cancel = (booked: { body: { manageToken: string } }) =>
  ctx
    .http()
    .post('/v1/public/appointments/' + booked.body.manageToken + '/cancel')
    .send({})
    .expect(200);

const preview = (h: Hold, promo: string) =>
  ctx
    .http()
    .post('/v1/public/holds/' + h.holdId + '/promo-code')
    .send({ holdToken: h.holdToken, code: promo });

async function signIn(who: Client): Promise<Auth> {
  await ctx
    .http()
    .post('/v1/client/auth/code')
    .send({ email: who.email, locale: 'pl' })
    .expect(202);
  const login = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email: who.email, code: lastCode(who.email), clientType: 'mobile' })
    .expect(200);
  return { Authorization: 'Bearer ' + login.body.token };
}

const referralUrl = (s: Salon = salon) => `/v1/organizations/${s.orgId}/loyalty/referral`;
const settings = async (s: Salon = salon) =>
  (await ctx.http().get(referralUrl(s)).set(s.owner.auth).expect(200)).body as {
    version: number;
    enabled: boolean;
    friendPercent: number;
    rewardGrosze: number;
    loyaltyEnabled: boolean;
    currency: string;
    friendsCame: number;
    bonusesGivenGrosze: number;
  };
async function saveReferral(data: object, s: Salon = salon) {
  const current = await settings(s);
  return ctx
    .http()
    .put(referralUrl(s))
    .set(s.owner.auth)
    .send({
      version: current.version,
      enabled: true,
      friendPercent: 15,
      rewardGrosze: 2000,
      ...data,
    });
}
async function saveProgram(enabled: boolean, s: Salon = salon) {
  const url = `/v1/organizations/${s.orgId}/loyalty/program`;
  const current = await ctx.http().get(url).set(s.owner.auth).expect(200);
  await ctx
    .http()
    .put(url)
    .set(s.owner.auth)
    .send({ version: current.body.version, enabled, cashbackPercent: 5 })
    .expect(200);
}

async function card(auth: Auth, s: Salon = salon): Promise<Card | undefined> {
  const res = await ctx.http().get('/v1/client/loyalty').set(auth).expect(200);
  return (res.body.items as Card[]).find((c) => c.organization.id === s.orgId);
}

/** The visit took place: moved into the past and marked "came". Returns its new version. */
async function came(id: string, s: Salon = salon): Promise<number> {
  const past = new Date(Date.now() - 2 * 60 * 60_000);
  const end = new Date(past.getTime() + 30 * 60_000);
  const moved = await ctx.prisma.appointment.update({
    where: { id },
    data: { startAt: past, endAt: end, blockedUntil: end },
  });
  const res = await ctx
    .http()
    .post(`${s.base}/appointments/${id}/status`)
    .set(s.owner.auth)
    .send({ version: moved.version, status: 'completed' })
    .expect(200);
  return res.body.version as number;
}

const pay = (id: string, version: number, paid = true, s: Salon = salon) =>
  ctx.http().post(`${s.base}/appointments/${id}/payment`).set(s.owner.auth).send({ version, paid });

/** Anna's card is made by a visit of her own, which has already taken place. */
async function referrer(who: Client = ANNA, hh = 8, s: Salon = salon) {
  const booked = await book(who, hh, undefined, s);
  expect(booked.status).toBe(200);
  await came(booked.body.appointment.id, s);
  const auth = await signIn(who);
  return { auth, code: (await card(auth, s))!.referral!.code };
}

const rewards = () =>
  ctx.prisma.loyaltyTransaction.findMany({
    where: { dedupeKey: { startsWith: 'referral:' } },
    orderBy: { createdAt: 'asc' },
  });

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setupSalon('owner@example.com', 'Barber');
  other = await setupSalon('other@example.com', 'Other Barber');
  day = addDays(localToday(Date.now(), TZ), 3);
  await saveProgram(true);
  expect((await saveReferral({})).status).toBe(200);
  ({ auth: anna, code } = await referrer());
});

describe('The salon’s settings', () => {
  it('start switched off with the defaults, and save the switch and the two numbers', async () => {
    expect(await settings(other)).toEqual({
      version: 0,
      enabled: false,
      friendPercent: 15,
      rewardGrosze: 2000,
      loyaltyEnabled: false,
      currency: 'PLN',
      currencies: ['PLN'],
      friendsCame: 0,
      bonusesGivenGrosze: 0,
      bonusesGiven: [{ currency: 'PLN', amountGrosze: 0 }],
    });
    const saved = await saveReferral({ friendPercent: 20, rewardGrosze: 3000 });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      version: 2,
      enabled: true,
      friendPercent: 20,
      rewardGrosze: 3000,
      loyaltyEnabled: true,
    });
    // Somebody else saved meanwhile.
    const stale = await ctx
      .http()
      .put(referralUrl())
      .set(salon.owner.auth)
      .send({ version: 1, enabled: false, friendPercent: 10, rewardGrosze: 1000 })
      .expect(409);
    expectError(stale.body, 'VERSION_CONFLICT');
    for (const bad of [
      { friendPercent: 0 },
      { friendPercent: 101 },
      { friendPercent: 12.5 },
      { rewardGrosze: 0 },
      { rewardGrosze: -100 },
      { enabled: 'yes' },
      { extra: 1 },
    ])
      expect((await saveReferral(bad)).status).toBe(400);
    const log = await ctx.prisma.auditLog.findFirst({
      where: { action: 'referral.settings.updated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(log?.metadata).toMatchObject({ friendPercent: 20, rewardGrosze: 3000 });
  });

  it('cannot be switched on while salon bonuses are off, and stops working when they go off', async () => {
    const refused = await saveReferral({}, other);
    expect(refused.status).toBe(409);
    expectError(refused.body, 'REFERRAL_NEEDS_LOYALTY');
    // The numbers can be prepared meanwhile.
    expect((await saveReferral({ enabled: false, friendPercent: 10 }, other)).status).toBe(200);

    await saveProgram(false);
    expect(await settings()).toMatchObject({ enabled: true, loyaltyEnabled: false });
    expectError((await book(MARTA, 10, code)).body, 'PROMO_NOT_FOUND');
    // Anna has no bonuses here, so the salon's card is gone with the program.
    expect(await card(anna)).toBeUndefined();
    await saveProgram(true);
    expect((await book(MARTA, 11, code)).status).toBe(200);
  });

  it('is for whoever may manage promo codes, and only in their own salon', async () => {
    const body = { version: 1, enabled: true, friendPercent: 50, rewardGrosze: 9900 };
    await ctx.http().get(referralUrl()).expect(401);
    // The owner of another salon.
    await ctx.http().get(referralUrl()).set(other.owner.auth).expect(404);
    await ctx.http().put(referralUrl()).set(other.owner.auth).send(body).expect(404);

    const pro = await signUp(ctx, 'pro@example.com');
    const membership = await ctx.prisma.membership.create({
      data: {
        organizationId: salon.orgId,
        userId: pro.userId,
        role: 'staff',
        staffAccess: 'specialist_pro',
        locations: { create: { locationId: salon.locationId } },
      },
    });
    await ctx.http().get(referralUrl()).set(pro.auth).expect(403);
    await ctx.http().put(referralUrl()).set(pro.auth).send(body).expect(403);
    await ctx
      .http()
      .get(salon.base + '/promo-codes')
      .set(pro.auth)
      .expect(403);
    await ctx
      .http()
      .put(`/v1/organizations/${salon.orgId}/members/${membership.id}/permissions`)
      .set(salon.owner.auth)
      .send({
        version: membership.version,
        access: 'specialist_pro',
        staffCategoryId: null,
        overrides: { manageSettings: true },
      })
      .expect(200);
    await ctx
      .http()
      .get(salon.base + '/promo-codes')
      .set(pro.auth)
      .expect(200);
    await ctx.http().get(referralUrl()).set(pro.auth).expect(200);
    await ctx.http().put(referralUrl()).set(pro.auth).send(body).expect(200);
    expect(await settings()).toMatchObject({ friendPercent: 50, rewardGrosze: 9900 });
    expect(await settings(other)).toMatchObject({ version: 0, friendPercent: 15 });
  });
});

describe('The personal code', () => {
  it('is eight letters and digits that cannot be mixed up', () => {
    for (let i = 0; i < 200; i++) expect(referralCodeText()).toMatch(/^[2-9A-HJ-KMNP-Z]{8}$/);
  });

  it('is made once when the card is first opened, one per client and salon', async () => {
    expect(code).toMatch(/^[2-9A-HJ-KMNP-Z]{8}$/);
    const again = await Promise.all([card(anna), card(anna), card(anna)]);
    expect(again.map((c) => c!.referral!.code)).toEqual([code, code, code]);
    expect(again[0]!.referral).toEqual({
      code,
      friendPercent: 15,
      rewardGrosze: 2000,
      currencies: ['PLN'],
      friends: [],
    });
    expect(await ctx.prisma.referralCode.count()).toBe(1);

    // Opened for the first time from two phones at once: still one code.
    await book(MARTA, 9);
    const marta = await signIn(MARTA);
    const [a, b] = await Promise.all([card(marta), card(marta)]);
    expect(a!.referral!.code).toBe(b!.referral!.code);
    expect(a!.referral!.code).not.toBe(code);
    expect(await ctx.prisma.referralCode.count()).toBe(2);

    // Her code in another salon is another code.
    await saveProgram(true, other);
    expect((await saveReferral({ friendPercent: 10, rewardGrosze: 1000 }, other)).status).toBe(200);
    const there = await referrer(ANNA, 8, other);
    expect(there.code).not.toBe(code);
    expect((await card(anna, other))!.referral).toMatchObject({ friendPercent: 10 });
  });

  it('is hidden while the salon has it switched off', async () => {
    expect((await saveReferral({ enabled: false })).status).toBe(200);
    const mine = await card(anna);
    expect(mine).toBeDefined();
    expect(mine!.referral).toBeNull();
    expectError((await book(MARTA, 10, code)).body, 'PROMO_NOT_FOUND');
    // No code is made for a client who opens the card meanwhile.
    await book(OLEG, 11);
    expect((await card(await signIn(OLEG)))!.referral).toBeNull();
    expect(await ctx.prisma.referralCode.count()).toBe(1);
  });

  it('is never a promo code of the salon, and a promo code may not take a personal code', async () => {
    const promo = { percent: 20, amountGrosze: null, serviceIds: [], validUntil: null };
    const taken = await ctx
      .http()
      .post(salon.base + '/promo-codes')
      .set(salon.owner.auth)
      .send({ ...promo, code: code.toLowerCase() })
      .expect(409);
    expectError(taken.body, 'PROMO_DUPLICATE');
    // Another salon knows nothing about Anna's code.
    await ctx
      .http()
      .post(other.base + '/promo-codes')
      .set(other.owner.auth)
      .send({ ...promo, code })
      .expect(201);
    const [start] = (
      await ctx
        .http()
        .post(salon.base + '/promo-codes')
        .set(salon.owner.auth)
        .send({ ...promo, code: 'START' })
        .expect(201)
    ).body;
    await ctx
      .http()
      .put(salon.base + '/promo-codes/' + start.id)
      .set(salon.owner.auth)
      .send({ ...promo, code, version: start.version })
      .expect(409);
    // A promo code that exists wins over a personal code spelled the same (cannot happen, but).
    const basia = await ctx.prisma.customer.create({
      data: { organizationId: salon.orgId, name: 'Basia', phone: '+48600100299' },
    });
    await ctx.prisma.referralCode.create({
      data: { organizationId: salon.orgId, customerId: basia.id, code: 'START' },
    });
    const booked = await book(MARTA, 10, 'START');
    expect(booked.body.appointment.promoCode).toEqual({
      code: 'START',
      currency: 'PLN',
      percent: 20,
      discountGrosze: 2400,
    });
  });
});

describe('The friend’s discount', () => {
  it('is the salon’s percentage on the service of a first booking, with the code as typed', async () => {
    const h = await hold(10);
    const quote = await preview(h, ` ${code.toLowerCase()} `).expect(200);
    expect(quote.body).toEqual({
      code,
      currency: 'PLN',
      percent: 15,
      priceGrosze: 12000,
      discountGrosze: 1800,
      totalGrosze: 10200,
      referral: true,
    });
    const booked = await book(MARTA, 11, code.toLowerCase());
    expect(booked.status).toBe(200);
    expect(booked.body.appointment).toMatchObject({
      promoCode: { code, percent: 15, discountGrosze: 1800, referral: true },
      discountGrosze: 1800,
    });
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: booked.body.appointment.id },
    });
    expect(visit).toMatchObject({
      promoCodeId: null,
      promoCodeText: code,
      promoPercent: 15,
      promoDiscountGrosze: 1800,
      referralRewardGrosze: 2000,
      priceGrosze: 12000,
    });
    // The salon sees the code on the visit like any promo code; nothing says whose it is.
    const staffView = await ctx
      .http()
      .get(`${salon.base}/appointments/${visit.id}`)
      .set(salon.owner.auth)
      .expect(200);
    expect(staffView.body.promoCode).toMatchObject({ code, discountGrosze: 1800, referral: true });
    expect(JSON.stringify(booked.body)).not.toContain('Anna');
    expect(JSON.stringify(booked.body)).not.toContain(ANNA.email);
  });

  it('is not for a returning client: any other visit that is not cancelled, also by phone', async () => {
    // Marta has a visit ahead.
    const first = await book(MARTA, 10);
    const again = await book(MARTA, 11, code);
    expect(again.status).toBe(409);
    expectError(again.body, 'PROMO_FIRST_VISIT_ONLY');
    // A refused code books nothing: the app books again without it.
    expect(await ctx.prisma.appointment.count({ where: { status: 'confirmed' } })).toBe(1);
    // Signed in, she is told before booking.
    const marta = await signIn(MARTA);
    const h = await hold(12);
    const asked = await ctx
      .http()
      .post('/v1/client/holds/' + h.holdId + '/promo-code')
      .set(marta)
      .send({ holdToken: h.holdToken, code })
      .expect(409);
    expectError(asked.body, 'PROMO_FIRST_VISIT_ONLY');
    // Cancelled: she is new again.
    await cancel(first);
    expect((await book(MARTA, 13, code)).status).toBe(200);

    // Oleg was written down by the salon after a phone call: another card, the same number.
    await ctx
      .http()
      .post(`${salon.base}/appointments`)
      .set(salon.owner.auth)
      .send({
        serviceId: salon.serviceId,
        staffId: salon.staffId,
        start: at(14),
        customer: { name: 'Oleg', phone: OLEG.phone },
      })
      .expect(201);
    expectError((await book(OLEG, 15, code)).body, 'PROMO_FIRST_VISIT_ONLY');
  });

  it('works once: the second booking with any personal code is refused', async () => {
    expect((await book(MARTA, 10, code)).status).toBe(200);
    expectError((await book(MARTA, 11, code)).body, 'PROMO_FIRST_VISIT_ONLY');
    // Oleg's own code does not help her either.
    await book(OLEG, 12);
    const olegCode = (await card(await signIn(OLEG)))!.referral!.code;
    expectError((await book(MARTA, 13, olegCode)).body, 'PROMO_FIRST_VISIT_ONLY');
    // …also after the first visit took place or was missed.
    const [visit] = await ctx.prisma.appointment.findMany({ where: { promoCodeText: code } });
    await came(visit!.id);
    expectError((await book(MARTA, 14, code)).body, 'PROMO_FIRST_VISIT_ONLY');
    await ctx.prisma.appointment.update({ where: { id: visit!.id }, data: { status: 'no_show' } });
    expectError((await book(MARTA, 15, code)).body, 'PROMO_FIRST_VISIT_ONLY');
  });

  it('never works for one’s own code, also from a second card with the same phone', async () => {
    // Anna's own visit is over; cancel-proof: the reason is the code, not the earlier visit.
    await ctx.prisma.appointment.updateMany({ data: { status: 'cancelled' } });
    const own = await book(ANNA, 10, code);
    expect(own.status).toBe(409);
    expectError(own.body, 'PROMO_OWN_CODE');
    expect(own.body.error.message).toBe('This is your own code: it is for your friends');
    const h = await hold(11);
    const asked = await ctx
      .http()
      .post('/v1/client/holds/' + h.holdId + '/promo-code')
      .set(anna)
      .send({ holdToken: h.holdToken, code })
      .expect(409);
    expectError(asked.body, 'PROMO_OWN_CODE');
    // Another email, her phone number.
    const twin = { ...ANNA, email: 'anna.second@example.com' };
    expectError((await book(twin, 12, code)).body, 'PROMO_OWN_CODE');
    // On a visit she has already booked.
    const plain = await book(ANNA, 13);
    const late = await ctx
      .http()
      .put('/v1/client/appointments/' + plain.body.appointment.id + '/promo-code')
      .set(anna)
      .send({ code })
      .expect(409);
    expectError(late.body, 'PROMO_OWN_CODE');
  });

  it('can be added to a first visit already booked, and is unknown in another salon', async () => {
    const booked = await book(MARTA, 10);
    const marta = await signIn(MARTA);
    const applied = await ctx
      .http()
      .put('/v1/client/appointments/' + booked.body.appointment.id + '/promo-code')
      .set(marta)
      .send({ code })
      .expect(200);
    expect(applied.body).toMatchObject({
      discountGrosze: 1800,
      promoCode: { code, percent: 15, referral: true },
    });
    expect((await card(anna))!.referral!.friends).toMatchObject([{ firstName: 'Marta' }]);
    expectError((await book(OLEG, 11, code, other)).body, 'PROMO_NOT_FOUND');
    expectError((await book(OLEG, 12, 'NOSUCH99')).body, 'PROMO_NOT_FOUND');
  });

  it('does not add to another discount: the better one stays', async () => {
    // Happy hours of 30% all day beat the friend's 15%.
    await ctx
      .http()
      .put(`${salon.base}/happy-hours`)
      .set(salon.owner.auth)
      .send({
        rules: [
          {
            weekdays: [1, 2, 3, 4, 5, 6, 7],
            start: '08:00',
            end: '20:00',
            discountPercent: 30,
            staffIds: [],
            serviceIds: [],
          },
        ],
      })
      .expect(200);
    const refused = await book(MARTA, 10, code);
    expect(refused.status).toBe(409);
    expectError(refused.body, 'PROMO_BETTER_DISCOUNT');
    const plain = await book(MARTA, 11);
    expect(plain.body.appointment.promoCode).toBeUndefined();
    expect(
      await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: plain.body.appointment.id } }),
    ).toMatchObject({ priceGrosze: 8400, happyHourPercent: 30, discountGrosze: 0 });
  });

  it('with smaller happy hours replaces them instead of adding up', async () => {
    await ctx
      .http()
      .put(`${salon.base}/happy-hours`)
      .set(salon.owner.auth)
      .send({
        rules: [
          {
            weekdays: [1, 2, 3, 4, 5, 6, 7],
            start: '08:00',
            end: '20:00',
            discountPercent: 10,
            staffIds: [],
            serviceIds: [],
          },
        ],
      })
      .expect(200);
    const booked = await book(MARTA, 10, code);
    expect(booked.status).toBe(200);
    expect(booked.body.appointment).toMatchObject({
      discountGrosze: 1800,
      promoCode: { code, discountGrosze: 1800 },
    });
    expect(
      await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: booked.body.appointment.id } }),
    ).toMatchObject({ priceGrosze: 12000, happyHourPercent: null, replacedHappyHourPercent: 10 });
  });

  it('two friends booking at the same moment both get it', async () => {
    const rivals = [await ready(MARTA, 10), await ready(OLEG, 11)];
    const results = await Promise.all(rivals.map((confirm) => confirm(code)));
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    for (const r of results)
      expect(r.body.appointment.promoCode).toMatchObject({ code, discountGrosze: 1800 });
    const friends = (await card(anna))!.referral!.friends;
    expect(friends.map((f) => f.firstName).sort()).toEqual(['Marta', 'Oleg']);
  });

  it('one friend booking two first visits at the same moment gets it once', async () => {
    const rivals = [await ready(MARTA, 10), await ready(MARTA, 11)];
    const results = await Promise.all(rivals.map((confirm) => confirm(code)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expectError(results.find((r) => r.status === 409)!.body, 'PROMO_FIRST_VISIT_ONLY');
    expect(await ctx.prisma.appointment.count({ where: { promoCodeText: code } })).toBe(1);
    expect((await card(anna))!.referral!.friends).toHaveLength(1);
  });
});

describe('The reward', () => {
  async function friendVisit(who: Client = MARTA, hh = 10) {
    const booked = await book(who, hh, code);
    expect(booked.status).toBe(200);
    return { id: booked.body.appointment.id as string, booked };
  }
  const balance = async () => (await card(anna))!.balance;

  it('waits for the visit, then is credited when it is completed and paid', async () => {
    const { id } = await friendVisit();
    const visitDay = day;
    expect((await card(anna))!.referral!.friends).toEqual([
      {
        firstName: 'Marta',
        date: visitDay,
        status: 'waiting',
        rewardGrosze: 2000,
        currency: 'PLN',
      },
    ]);
    expect(await balance()).toBe(0);
    expect(await settings()).toMatchObject({ friendsCame: 0, bonusesGivenGrosze: 0 });

    const version = await came(id);
    // Completed but not paid yet: still waiting.
    expect((await card(anna))!.referral!.friends[0]).toMatchObject({ status: 'waiting' });
    expect(await rewards()).toHaveLength(0);

    await pay(id, version).expect(200);
    const mine = await card(anna);
    expect(mine!.balance).toBe(20);
    expect(mine!.referral!.friends).toMatchObject([
      { firstName: 'Marta', status: 'rewarded', rewardGrosze: 2000 },
    ]);
    const [entry] = await rewards();
    expect(entry).toMatchObject({
      type: 'earn',
      points: 2000,
      balanceAfter: 2000,
      appointmentId: null,
      dedupeKey: `referral:${id}:0`,
      note: 'Refer a friend',
    });
    // Valid like earned bonuses (12 months by default).
    expect(entry!.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 300 * 86_400_000);
    expect(await settings()).toMatchObject({ friendsCame: 1, bonusesGivenGrosze: 2000 });
  });

  it('is what was promised at booking, whatever the salon changes later', async () => {
    const { id } = await friendVisit();
    expect((await saveReferral({ rewardGrosze: 5000, friendPercent: 50 })).status).toBe(200);
    expect((await card(anna))!.referral).toMatchObject({
      rewardGrosze: 5000,
      friends: [{ status: 'waiting', rewardGrosze: 2000 }],
    });
    // Switched off before the friend came: the promise stays.
    expect((await saveReferral({ enabled: false })).status).toBe(200);
    await pay(id, await came(id)).expect(200);
    expect((await rewards())[0]).toMatchObject({ points: 2000 });
    expect((await saveReferral({ enabled: true })).status).toBe(200);
    expect(await balance()).toBe(20);
  });

  it('is credited once, however many times the payment is confirmed', async () => {
    const { id } = await friendVisit();
    const version = await came(id);
    const results = await Promise.all([1, 2, 3, 4].map(() => pay(id, version)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    expect(await rewards()).toHaveLength(1);
    expect(await balance()).toBe(20);
    // Confirming a paid visit once more is harmless: it is already paid.
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
    await pay(id, visit.version).expect(200);
    expect(await rewards()).toHaveLength(1);
    expect(await balance()).toBe(20);
    // The ledger itself refuses a second entry for the same payment.
    const [entry] = await rewards();
    await expect(
      ctx.prisma.loyaltyTransaction.create({
        data: {
          accountId: entry!.accountId,
          type: 'earn',
          points: 2000,
          balanceAfter: 4000,
          dedupeKey: entry!.dedupeKey,
        },
      }),
    ).rejects.toThrow();
    expect(await settings()).toMatchObject({ friendsCame: 1, bonusesGivenGrosze: 2000 });
  });

  it('is taken back when the payment is undone, and credited again when paid again', async () => {
    const { id } = await friendVisit();
    const paid = await pay(id, await came(id)).expect(200);
    expect(await balance()).toBe(20);
    const undone = await pay(id, paid.body.version, false).expect(200);
    expect(await balance()).toBe(0);
    expect((await card(anna))!.referral!.friends).toMatchObject([{ status: 'waiting' }]);
    expect(await settings()).toMatchObject({ friendsCame: 0, bonusesGivenGrosze: 0 });
    const history = await ctx.prisma.loyaltyTransaction.findMany({
      where: { account: { customer: { email: ANNA.email } } },
      orderBy: { createdAt: 'asc' },
    });
    expect(history.map((t) => [t.type, t.points])).toEqual([
      ['earn', 2000],
      ['reverse', -2000],
    ]);
    expect(history[1]).toMatchObject({ reversesId: history[0]!.id, appointmentId: null });

    const again = await pay(id, undone.body.version).expect(200);
    expect(await balance()).toBe(20);
    expect((await rewards()).map((t) => t.dedupeKey)).toEqual([
      `referral:${id}:0`,
      `referral:${id}:1`,
    ]);
    // "Did not come" after all: the visit is no longer paid, the reward goes back.
    await ctx
      .http()
      .post(`${salon.base}/appointments/${id}/status`)
      .set(salon.owner.auth)
      .send({ version: again.body.version, status: 'no_show' })
      .expect(200);
    expect(await balance()).toBe(0);
    // A friend who did not come owes nothing and is not listed.
    expect((await card(anna))!.referral!.friends).toEqual([]);
  });

  it('takes back only what is left when part of it was already spent', async () => {
    const { id } = await friendVisit();
    const paid = await pay(id, await came(id)).expect(200);
    const account = await ctx.prisma.loyaltyAccount.findFirstOrThrow({
      where: { customer: { email: ANNA.email } },
    });
    await ctx.prisma.loyaltyAccount.update({ where: { id: account.id }, data: { balance: 500 } });
    await pay(id, paid.body.version, false).expect(200);
    expect(await balance()).toBe(0);
    const reverse = await ctx.prisma.loyaltyTransaction.findFirstOrThrow({
      where: { type: 'reverse' },
    });
    expect(reverse).toMatchObject({ points: -500, balanceAfter: 0 });
  });

  it('disappears when the friend cancels, and the friend may use a code on a new first booking', async () => {
    const { booked } = await friendVisit();
    expect((await card(anna))!.referral!.friends).toHaveLength(1);
    await cancel(booked);
    expect((await card(anna))!.referral!.friends).toEqual([]);
    const again = await book(MARTA, 12, code);
    expect(again.status).toBe(200);
    expect(again.body.appointment.promoCode).toMatchObject({ code, discountGrosze: 1800 });
    const id = again.body.appointment.id as string;
    await pay(id, await came(id)).expect(200);
    expect(await rewards()).toHaveLength(1);
    expect(await balance()).toBe(20);
    expect(await settings()).toMatchObject({ friendsCame: 1, bonusesGivenGrosze: 2000 });
  });

  it('has no cap: every friend who comes brings one', async () => {
    const friends = [MARTA, OLEG, client(4, 'Igor Lis'), client(5, 'Ewa Maj')];
    for (const [i, who] of friends.entries()) {
      const { id } = await friendVisit(who, 10 + i);
      await pay(id, await came(id)).expect(200);
    }
    expect(await balance()).toBe(80);
    expect(await settings()).toMatchObject({ friendsCame: 4, bonusesGivenGrosze: 8000 });
    expect((await card(anna))!.referral!.friends.map((f) => f.status)).toEqual(
      Array(4).fill('rewarded'),
    );
  });

  it('is not owed when the friend’s discount was replaced by another one', async () => {
    const { id } = await friendVisit();
    const [start] = (
      await ctx
        .http()
        .post(salon.base + '/promo-codes')
        .set(salon.owner.auth)
        .send({ code: 'START', percent: 30, amountGrosze: null, serviceIds: [], validUntil: null })
        .expect(201)
    ).body;
    const marta = await signIn(MARTA);
    const swapped = await ctx
      .http()
      .put('/v1/client/appointments/' + id + '/promo-code')
      .set(marta)
      .send({ code: 'START' })
      .expect(200);
    expect(swapped.body.promoCode).toEqual({
      code: 'START',
      currency: 'PLN',
      percent: 30,
      discountGrosze: 3600,
    });
    expect(await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } })).toMatchObject({
      promoCodeId: start.id,
      referralCodeId: null,
      referralRewardGrosze: null,
    });
    expect((await card(anna))!.referral!.friends).toEqual([]);
    await pay(id, await came(id)).expect(200);
    expect(await rewards()).toHaveLength(0);
  });

  it('is not paid while salon bonuses are off on the day of payment', async () => {
    const { id } = await friendVisit();
    await saveProgram(false);
    await pay(id, await came(id)).expect(200);
    expect(await rewards()).toHaveLength(0);
    await saveProgram(true);
    expect((await card(anna))!.referral!.friends).toEqual([]);
    expect(await balance()).toBe(0);
  });
});

describe('Privacy', () => {
  it('shows the client only the friend’s first name, the day and the reward', async () => {
    const booked = await book(MARTA, 10, code);
    const id = booked.body.appointment.id as string;
    await pay(id, await came(id)).expect(200);
    const res = await ctx.http().get('/v1/client/loyalty').set(anna).expect(200);
    const mine = (res.body.items as Card[])[0]!;
    expect(Object.keys(mine.referral!.friends[0]!).sort()).toEqual([
      'currency',
      'date',
      'firstName',
      'rewardGrosze',
      'status',
    ]);
    const text = JSON.stringify(res.body);
    for (const secret of ['Nowak', MARTA.email, MARTA.phone, id])
      expect(text).not.toContain(secret);
    // The history entry of the reward names no visit and no service of the friend.
    expect(mine.history[0]).toMatchObject({ type: 'earn', points: 20, serviceName: null });

    // The friend learns nothing about who invited them.
    const marta = await signIn(MARTA);
    const hers = await ctx
      .http()
      .get('/v1/client/appointments/' + id)
      .set(marta)
      .expect(200);
    const friendSees = JSON.stringify([hers.body, booked.body, await card(marta)]);
    for (const secret of ['Anna', 'Kowalska', ANNA.email, ANNA.phone])
      expect(friendSees).not.toContain(secret);
  });

  const customerId = async (who: Client) =>
    (await ctx.prisma.customer.findFirstOrThrow({ where: { email: who.email } })).id;
  const erase = async (id: string) => {
    const customer = await ctx.prisma.customer.findUniqueOrThrow({ where: { id } });
    return ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/customers/${id}/anonymize`)
      .set(salon.owner.auth)
      .send({ version: customer.version });
  };

  it('erasing the friend leaves the reward and takes the name off the list', async () => {
    const booked = await book(MARTA, 10, code);
    const id = booked.body.appointment.id as string;
    await pay(id, await came(id)).expect(200);
    await erase(await customerId(MARTA)).then((r) => expect(r.status).toBe(200));
    const mine = await card(anna);
    expect(mine!.balance).toBe(20);
    expect(mine!.referral!.friends).toEqual([
      {
        firstName: null,
        date: expect.any(String),
        status: 'rewarded',
        rewardGrosze: 2000,
        currency: 'PLN',
      },
    ]);
    expect(JSON.stringify(mine)).not.toContain('Marta');
    expect(await settings()).toMatchObject({ friendsCame: 1, bonusesGivenGrosze: 2000 });
    // Undoing the payment afterwards still works.
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
    await pay(id, visit.version, false).expect(200);
    expect((await card(anna))!.balance).toBe(0);
  });

  it('erasing the client who invited removes the code; friends keep the discount, nothing breaks', async () => {
    // One friend has come and paid, another is still to come.
    const first = await book(MARTA, 10, code);
    const paidId = first.body.appointment.id as string;
    const paid = await pay(paidId, await came(paidId)).expect(200);
    const second = await book(OLEG, 11, code);
    const pendingId = second.body.appointment.id as string;

    const annaId = await customerId(ANNA);
    await erase(annaId).then((r) => expect(r.status).toBe(200));
    expect(await ctx.prisma.referralCode.count()).toBe(0);
    // The code is dead for new friends.
    expectError((await book(client(4, 'Igor Lis'), 12, code)).body, 'PROMO_NOT_FOUND');
    // Oleg's booking keeps its discount and can be completed and paid; no reward is created.
    const pending = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: pendingId } });
    expect(pending).toMatchObject({
      referralCodeId: null,
      referralRewardGrosze: 2000,
      promoCodeText: code,
      discountGrosze: 1800,
    });
    await pay(pendingId, await came(pendingId)).expect(200);
    expect(await rewards()).toHaveLength(1);
    // The salon's counters keep both visits; the paid reward stays in the ledger.
    expect(await settings()).toMatchObject({ friendsCame: 2, bonusesGivenGrosze: 2000 });
    // Undoing the first friend's payment does not fail either.
    await pay(paidId, paid.body.version, false).expect(200);
    // Oleg's visit still shows its discount to him and to the salon, with no name attached.
    const staffView = await ctx
      .http()
      .get(`${salon.base}/appointments/${pendingId}`)
      .set(salon.owner.auth)
      .expect(200);
    expect(staffView.body.promoCode).toMatchObject({ code, discountGrosze: 1800, referral: true });
    // Anna's card has no email any more: her app shows no card of this salon.
    expect(await card(anna)).toBeUndefined();
    // A personal code that is gone can be taken by a promo code.
    await ctx
      .http()
      .post(salon.base + '/promo-codes')
      .set(salon.owner.auth)
      .send({ code, percent: 5, amountGrosze: null, serviceIds: [], validUntil: null })
      .expect(201);
  });
});

/**
 * Owner 26.12.2026: the client who invited gets a push when the reward is credited — "your friend
 * came: +20 zł". Queued with the ledger entry, so once per credit; never names the friend.
 */
describe('The push about the reward', () => {
  const PHONE = 'ExponentPushToken[AnnaPhone0000001]';
  const drain = () => ctx.app.get(OutboxService).drain();
  const pushes = () => ctx.clientPush.sent.filter((p) => p.data.type === 'referral_reward');
  const queued = () =>
    ctx.prisma.notificationOutbox.findMany({
      where: { type: 'referral_reward' },
      orderBy: { createdAt: 'asc' },
    });
  const amount = (text: string) => text.replace(/\u00a0/g, ' ');

  async function phone(auth: Auth, locale: string, token = PHONE) {
    await ctx
      .http()
      .post('/v1/client/push-devices')
      .set(auth)
      .send({ token, platform: 'ios', locale })
      .expect(204);
  }
  /** Marta booked with Anna's code and came; the visit is not paid yet. */
  async function friendCame(who: Client = MARTA, hh = 10) {
    const booked = await book(who, hh, code);
    expect(booked.status).toBe(200);
    const id = booked.body.appointment.id as string;
    return { id, version: await came(id) };
  }
  async function eraseAnna() {
    const customer = await ctx.prisma.customer.findFirstOrThrow({ where: { email: ANNA.email } });
    await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/customers/${customer.id}/anonymize`)
      .set(salon.owner.auth)
      .send({ version: customer.version })
      .expect(200);
  }

  beforeEach(async () => {
    await phone(anna, 'pl');
    // The emails and pushes of the bookings so far are out of the way.
    await drain();
    ctx.clientPush.clear();
  });

  it('goes once when the reward is credited: the salon, the amount, never the friend', async () => {
    await phone(anna, 'ru', 'ExponentPushToken[AnnaTablet000001]');
    const { id, version } = await friendCame();
    await drain();
    // Came, but not paid: no reward, so nothing to tell.
    expect(await queued()).toEqual([]);
    expect(pushes()).toEqual([]);

    await pay(id, version).expect(200);
    const [entry] = await rewards();
    expect(await queued()).toMatchObject([
      { status: 'pending', dedupeKey: `referral_reward:${entry!.id}`, pushedAt: null },
    ]);
    const mailsBefore = ctx.mail.allTo(ANNA.email).length;
    await drain();
    const sent = pushes();
    expect(sent.map((p) => ({ ...p, body: amount(p.body) }))).toEqual([
      {
        to: PHONE,
        title: 'Barber Centrum',
        body: 'Twój znajomy przyszedł: +20,00 zł w bonusach.',
        data: { type: 'referral_reward', organizationId: salon.orgId },
      },
      {
        to: 'ExponentPushToken[AnnaTablet000001]',
        title: 'Barber Centrum',
        body: 'Ваш друг пришёл: +20,00 zł бонусами.',
        data: { type: 'referral_reward', organizationId: salon.orgId },
      },
    ]);
    // A lock screen shows it: nothing of the friend or of the visit.
    const shown = JSON.stringify(sent);
    for (const secret of ['Marta', 'Nowak', MARTA.email, MARTA.phone, id, 'Strzyżenie'])
      expect(shown).not.toContain(secret);
    // A push only: no email about it.
    expect(ctx.mail.allTo(ANNA.email)).toHaveLength(mailsBefore);
    const [row] = await queued();
    expect(row).toMatchObject({ status: 'sent' });
    expect(row!.pushedAt).not.toBeNull();

    // Confirming the paid visit again credits nothing and tells nothing.
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
    await pay(id, visit.version).expect(200);
    await drain();
    expect(await queued()).toHaveLength(1);
    expect(pushes()).toHaveLength(2);
  });

  it('is a service message: it does not need the card’s marketing consent', async () => {
    expect(
      await ctx.prisma.consentRecord.count({
        where: { type: 'marketing', customer: { email: ANNA.email } },
      }),
    ).toBe(0);
    const { id, version } = await friendCame();
    await pay(id, version).expect(200);
    await drain();
    expect(pushes()).toHaveLength(1);
  });

  it('several payments confirmed at once make one push', async () => {
    const { id, version } = await friendCame();
    await Promise.all([1, 2, 3, 4].map(() => pay(id, version)));
    await drain();
    expect(await rewards()).toHaveLength(1);
    expect(await queued()).toHaveLength(1);
    expect(pushes()).toHaveLength(1);
  });

  it('nothing goes when the payment is undone; paid again and credited again — one more', async () => {
    const { id, version } = await friendCame();
    const paid = await pay(id, version).expect(200);
    await drain();
    expect(pushes()).toHaveLength(1);

    const undone = await pay(id, paid.body.version, false).expect(200);
    await drain();
    // Taking the reward back is silent.
    expect(await queued()).toHaveLength(1);
    expect(pushes()).toHaveLength(1);

    // The ledger credits again (a new entry), so the client hears of it again: one per credit.
    const again = await pay(id, undone.body.version).expect(200);
    const entries = await rewards();
    expect(entries).toHaveLength(2);
    expect((await queued()).map((row) => row.dedupeKey)).toEqual(
      entries.map((e) => `referral_reward:${e.id}`),
    );
    await drain();
    await drain();
    expect(pushes()).toHaveLength(2);

    // "Did not come" after all: the reward goes back without a word.
    await ctx
      .http()
      .post(`${salon.base}/appointments/${id}/status`)
      .set(salon.owner.auth)
      .send({ version: again.body.version, status: 'no_show' })
      .expect(200);
    await drain();
    expect(await queued()).toHaveLength(2);
    expect(pushes()).toHaveLength(2);
  });

  it('a reward taken back before the push went is not announced', async () => {
    const { id, version } = await friendCame();
    const paid = await pay(id, version).expect(200);
    const undone = await pay(id, paid.body.version, false).expect(200);
    await drain();
    expect(await queued()).toMatchObject([{ status: 'skipped', pushedAt: null }]);
    expect(pushes()).toEqual([]);
    // Paid again: the one reward the client has is announced once.
    await pay(id, undone.body.version).expect(200);
    await drain();
    expect((await queued()).map((row) => row.status)).toEqual(['skipped', 'sent']);
    expect(pushes()).toHaveLength(1);
  });

  it('no reward — no push: salon bonuses off on the day of payment', async () => {
    const { id, version } = await friendCame();
    await saveProgram(false);
    await pay(id, version).expect(200);
    await drain();
    expect(await rewards()).toHaveLength(0);
    expect(await queued()).toEqual([]);
    expect(pushes()).toEqual([]);
  });

  it('an erased client gets nothing: neither for a reward waiting in the queue nor later', async () => {
    const first = await friendCame();
    const second = await friendCame(OLEG, 11);
    await pay(first.id, first.version).expect(200);
    expect(await queued()).toHaveLength(1);
    // The phone stays signed in with the old email; the card no longer has one.
    await eraseAnna();
    expect(await ctx.prisma.clientPushDevice.count()).toBe(1);
    await drain();
    expect(await queued()).toMatchObject([{ status: 'skipped', pushedAt: null }]);
    // The code went with the card: the second friend's payment credits and queues nothing.
    await pay(second.id, second.version).expect(200);
    await drain();
    expect(await queued()).toHaveLength(1);
    expect(pushes()).toEqual([]);
  });

  it('without the app on a phone the reward is credited and the queue is not held up', async () => {
    await ctx.prisma.clientPushDevice.deleteMany();
    const { id, version } = await friendCame();
    await pay(id, version).expect(200);
    await drain();
    expect((await card(anna))!.balance).toBe(20);
    expect(await queued()).toMatchObject([{ status: 'sent', attempts: 1 }]);
    expect(pushes()).toEqual([]);
  });

  it('a push that fails is not repeated and does not undo the reward', async () => {
    const { id, version } = await friendCame();
    await pay(id, version).expect(200);
    ctx.clientPush.failing = true;
    try {
      await drain();
    } finally {
      ctx.clientPush.failing = false;
    }
    await drain();
    expect(await queued()).toMatchObject([{ status: 'sent' }]);
    expect(pushes()).toEqual([]);
    expect((await card(anna))!.balance).toBe(20);
  });

  it('has its words in every client language, with the amount in złoty', () => {
    const reward = { salonName: 'Barber Centrum', rewardGrosze: 2000, currency: 'PLN' };
    const bodies = (
      [
        'pl',
        'uk',
        'ru',
        'en',
        'tr',
        'sq',
        'lt',
        'de',
        'fr',
        'es',
        'it',
        'pt',
        'lv',
        'et',
        'cs',
        'sk',
        'nl',
        'ro',
        'bg',
        'hr',
        'sl',
        'da',
        'sv',
        'fi',
        'el',
        'hu',
      ] as const
    ).map((locale) => {
      const text = referralRewardPushText(locale, reward);
      expect(text.title).toBe('Barber Centrum');
      return amount(text.body);
    });
    expect(bodies).toEqual([
      'Twój znajomy przyszedł: +20,00 zł w bonusach.',
      'Ваш друг прийшов: +20,00 zł бонусами.',
      'Ваш друг пришёл: +20,00 zł бонусами.',
      'Your friend came: +20,00 zł in bonuses.',
      'Arkadaşınız geldi: +20,00 zł bonus.',
      'Miku juaj erdhi: +20,00 zł bonuse.',
      'Apsilankė Jūsų draugas: +20,00 zł bonusų.',
      'Ihre Empfehlung war da: +20,00 zł Bonusguthaben.',
      'Votre ami est venu : +20,00 zł de bonus.',
      'Su amigo ha venido: +20,00 zł de bonus.',
      'Il Suo amico è venuto: +20,00 zł di bonus.',
      'O seu amigo veio: +20,00 zł de bónus.',
      'Jūsu draugs atnāca: +20,00 zł bonusos.',
      'Teie sõber käis salongis: +20,00 zł boonustena.',
      'Váš známý přišel: +20,00 zł v bonusech.',
      'Prišiel k nám človek, ktorého ste pozvali: +20,00 zł v bonusoch.',
      'Je vriend(in) is geweest: +20,00 zł bonus.',
      'Prietenul dvs. a venit: +20,00 zł în bonusuri.',
      'Ваш познат дойде: +20,00 zł в бонуси.',
      'Vaš je prijatelj došao: +20,00 zł u bonusima.',
      'Prišel je nekdo po vašem priporočilu: +20,00 zł bonusov.',
      'Din ven har været på besøg: +20,00 zł i bonus.',
      'Din vän har varit här: +20,00 zł i bonus.',
      'Ystäväsi kävi: +20,00 zł bonusta.',
      'Ο φίλος σας μας επισκέφθηκε: +20,00 zł σε μπόνους.',
      'Az ismerőse eljött hozzánk: +20,00 zł bónusz.',
    ]);
    expect(amount(referralRewardPushText('pl', { ...reward, rewardGrosze: 12550 }).body)).toBe(
      'Twój znajomy przyszedł: +125,50 zł w bonusach.',
    );
  });
});
