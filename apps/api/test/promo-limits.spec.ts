import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { promoStatus } from '../src/scheduling/promo-codes';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Promo codes (owner 26.12.2026): "only for the first visit", "once per client" as a choice of
 * the salon, and a total number of uses.
 */

const TZ = 'Europe/Warsaw';

interface Salon {
  owner: SignedInUser;
  orgId: string;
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

const client = (n: number): Client => ({
  name: 'Klient ' + n,
  phone: '+4860010020' + n,
  email: `client${n}@example.com`,
});
const ANNA = client(1);
const BASIA = client(2);
const CELINA = client(3);

let ctx: TestContext;
let salon: Salon;
let other: Salon;
let day: string;

/** A service, a person doing it every day 09:00–18:00, and online booking switched on. */
async function open(owner: SignedInUser, base: string) {
  const serviceId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id as string;
  const staffId = (
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Kasia', serviceIds: [serviceId] })
      .expect(201)
  ).body.id as string;
  await ctx
    .http()
    .put(`${base}/staff/${staffId}/working-hours`)
    .set(owner.auth)
    .send({
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '09:00', end: '18:00' }],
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
  return { owner, orgId, base, slug, ...(await open(owner, base)) };
}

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
});

const at = (hh: number) => new Date(zonedToInstant(day, hh * 60, TZ)).toISOString();

function lastCode(email: string): string {
  const match = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error('no code sent');
  return match[1];
}

async function hold(hh: number, s: Salon = salon) {
  // These tests book more visits from one address than the limit on holds allows.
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
  return (code?: string) =>
    ctx
      .http()
      .post(`/v1/public/holds/${h.holdId}/confirm`)
      .send({ holdToken: h.holdToken, code: emailCode, ...(code ? { promoCode: { code } } : {}) });
}

/** Books online with the email code; `code` is the promo code. */
const book = async (who: Client, hh: number, code?: string, s: Salon = salon) =>
  (await ready(who, hh, s))(code);

const cancel = (booked: { body: { manageToken: string } }) =>
  ctx
    .http()
    .post('/v1/public/appointments/' + booked.body.manageToken + '/cancel')
    .send({})
    .expect(200);

const terms = {
  code: 'START',
  percent: 20,
  amountGrosze: null,
  serviceIds: [] as string[],
  validUntil: null,
};
const save = (data: object = {}) =>
  ctx
    .http()
    .post(salon.base + '/promo-codes')
    .set(salon.owner.auth)
    .send({ ...terms, ...data });
const edit = (id: string, data: object) =>
  ctx
    .http()
    .put(salon.base + '/promo-codes/' + id)
    .set(salon.owner.auth)
    .send({ ...terms, ...data });
const codes = async () =>
  (
    await ctx
      .http()
      .get(salon.base + '/promo-codes')
      .set(salon.owner.auth)
      .expect(200)
  ).body as {
    id: string;
    code: string;
    version: number;
    uses: number;
    maxUses: number | null;
    oncePerClient: boolean;
    firstVisitOnly: boolean;
  }[];
const preview = (h: Hold, code = 'START') =>
  ctx
    .http()
    .post('/v1/public/holds/' + h.holdId + '/promo-code')
    .send({ holdToken: h.holdToken, code });

async function signIn(who: Client) {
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

/** A visit the salon entered itself, as for a client who phoned. */
const salonVisit = (s: Salon, base: string, ids: { serviceId: string; staffId: string }, hh = 9) =>
  ctx
    .http()
    .post(`${base}/appointments`)
    .set(s.owner.auth)
    .send({
      ...ids,
      start: at(hh),
      allowOutsideHours: true,
      customer: { name: ANNA.name, phone: ANNA.phone },
    })
    .expect(201);

describe('Promo code settings', () => {
  it('includes the last day until midnight at the salon, even when UTC is still a day behind', () => {
    const promo = { validUntil: new Date('2026-07-01'), stoppedAt: null };
    const midnight = Date.parse('2026-07-01T22:00:00Z');
    const clock = vi.spyOn(Date, 'now');
    try {
      clock.mockReturnValue(midnight - 1);
      expect(promoStatus(promo, TZ)).toBe('active');
      clock.mockReturnValue(midnight);
      expect(promoStatus(promo, TZ)).toBe('expired');
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps a code saved the old way as it was: once per client, no other limit', async () => {
    const [code] = (await save().expect(201)).body;
    expect(code).toMatchObject({
      firstVisitOnly: false,
      oncePerClient: true,
      maxUses: null,
      uses: 0,
    });
  });

  it('saves and edits the settings, keeps them when an edit leaves them out, refuses a bad limit', async () => {
    await save({ maxUses: 0 }).expect(400);
    await save({ maxUses: 1.5 }).expect(400);
    await save({ maxUses: -3 }).expect(400);
    await save({ oncePerClient: 'yes' }).expect(400);
    const [code] = (
      await save({ firstVisitOnly: true, oncePerClient: false, maxUses: 50 }).expect(201)
    ).body;
    expect(code).toMatchObject({ firstVisitOnly: true, oncePerClient: false, maxUses: 50 });
    // An app that does not know the settings yet must not wipe them.
    const [kept] = (await edit(code.id, { version: 1, percent: 30 }).expect(200)).body;
    expect(kept).toMatchObject({
      percent: 30,
      firstVisitOnly: true,
      oncePerClient: false,
      maxUses: 50,
    });
    const [changed] = (
      await edit(code.id, {
        version: 2,
        firstVisitOnly: false,
        oncePerClient: true,
        maxUses: null,
      }).expect(200)
    ).body;
    expect(changed).toMatchObject({ firstVisitOnly: false, oncePerClient: true, maxUses: null });
    await edit(code.id, { version: 3, maxUses: 0 }).expect(400);
  });
});

describe('"Only for the first visit"', () => {
  beforeEach(async () => {
    // Not once per client here, so that every refusal below is the first-visit rule itself.
    await save({ firstVisitOnly: true, oncePerClient: false }).expect(201);
  });

  it('gives the discount on the first visit and refuses the next one, upcoming or past', async () => {
    const first = await book(ANNA, 10, 'START');
    expect(first.status).toBe(200);
    expect(first.body.appointment.promoCode).toMatchObject({ code: 'START', discountGrosze: 1600 });
    // The first visit is still to come.
    const again = await book(ANNA, 11, 'START');
    expect(again.status).toBe(409);
    expectError(again.body, 'PROMO_FIRST_VISIT_ONLY');
    expect(again.body.error.message).toBe('This code is for the first visit only');
    // A refused code books nothing.
    expect(await ctx.prisma.appointment.count({ where: { status: 'confirmed' } })).toBe(1);
    // …and after it took place, or was missed.
    const id = first.body.appointment.id as string;
    const endAt = new Date(Date.now() - 60_000);
    for (const [i, status] of (['completed', 'no_show'] as const).entries()) {
      await ctx.prisma.appointment.update({
        where: { id },
        data: { status, startAt: new Date(endAt.getTime() - 30 * 60_000), endAt },
      });
      expectError((await book(ANNA, 12 + i, 'START')).body, 'PROMO_FIRST_VISIT_ONLY');
    }
    // Somebody else is new here.
    expect((await book(BASIA, 14, 'START')).status).toBe(200);
    expect((await codes())[0]!.uses).toBe(2);
  });

  it('counts a visit booked without the code, and forgets a cancelled one', async () => {
    const plain = await book(ANNA, 10);
    expect(plain.status).toBe(200);
    expectError((await book(ANNA, 11, 'START')).body, 'PROMO_FIRST_VISIT_ONLY');
    await cancel(plain);
    expect((await book(ANNA, 12, 'START')).status).toBe(200);
  });

  it('counts a visit in another location of the same company, never one in another salon', async () => {
    // Another company's client is still new here.
    expect((await book(ANNA, 10, undefined, other)).status).toBe(200);
    expect((await preview(await hold(10))).status).toBe(200);
    const second = await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/locations`)
      .set(salon.owner.auth)
      .send({ ...LOCATION, name: 'Barber Mokotów' })
      .expect(201);
    const base = `/v1/organizations/${salon.orgId}/locations/${second.body.id}`;
    const elsewhere = {
      ...salon,
      base,
      slug: second.body.slug,
      ...(await open(salon.owner, base)),
    };
    expect((await book(ANNA, 11, undefined, elsewhere)).status).toBe(200);
    expectError((await book(ANNA, 12, 'START')).body, 'PROMO_FIRST_VISIT_ONLY');
  });

  it('knows a client the salon booked by phone, under another card with the same number', async () => {
    await salonVisit(salon, salon.base, salon);
    // Same number, a card without the email: the online booking would make its own card.
    expectError((await book(ANNA, 11, 'START')).body, 'PROMO_FIRST_VISIT_ONLY');
    expect(await ctx.prisma.customer.count({ where: { email: ANNA.email } })).toBe(0);
    expect((await book(BASIA, 12, 'START')).status).toBe(200);
  });

  it('tells a signed-in client before booking, and when the code is added to a booked visit', async () => {
    const booked = await book(ANNA, 10);
    const auth = await signIn(ANNA);
    const h = await hold(11);
    const asked = await ctx
      .http()
      .post('/v1/client/holds/' + h.holdId + '/promo-code')
      .set(auth)
      .send({ holdToken: h.holdToken, code: 'START' })
      .expect(409);
    expectError(asked.body, 'PROMO_FIRST_VISIT_ONLY');
    // Without signing in nobody is known yet: the quote is given, the booking itself refuses.
    expect((await preview(h)).status).toBe(200);
    const confirmed = await ctx
      .http()
      .post('/v1/client/holds/' + h.holdId + '/confirm')
      .set(auth)
      .send({ ...ANNA, locale: 'pl', acceptTerms: true, holdToken: h.holdToken })
      .expect(200);
    const url = '/v1/client/appointments/' + confirmed.body.appointment.id + '/promo-code';
    const late = await ctx.http().put(url).set(auth).send({ code: 'START' }).expect(409);
    expectError(late.body, 'PROMO_FIRST_VISIT_ONLY');
    // The only visit left is the first one again.
    await cancel(booked);
    const applied = await ctx.http().put(url).set(auth).send({ code: 'START' }).expect(200);
    expect(applied.body.discountGrosze).toBe(1600);
  });
});

describe('"Once per client"', () => {
  it('refuses the second visit of the same client, and gives the use back on cancellation', async () => {
    await save({ oncePerClient: true }).expect(201);
    const first = await book(ANNA, 10, 'START');
    expect(first.status).toBe(200);
    const again = await book(ANNA, 11, 'START');
    expect(again.status).toBe(409);
    expectError(again.body, 'PROMO_USED');
    expect(again.body.error.message).toBe('You have already used this code');
    expect((await book(BASIA, 12, 'START')).status).toBe(200);
    await cancel(first);
    expect((await book(ANNA, 13, 'START')).status).toBe(200);
    expect((await codes())[0]!.uses).toBe(2);
  });

  it('switched off: the same client uses the code on every visit', async () => {
    await save({ oncePerClient: false }).expect(201);
    for (const hour of [10, 11, 12]) expect((await book(ANNA, hour, 'START')).status).toBe(200);
    expect((await codes())[0]!.uses).toBe(3);
  });

  it('switched on later: the client who has a visit with the code cannot use it again', async () => {
    const [code] = (await save({ oncePerClient: false }).expect(201)).body;
    expect((await book(ANNA, 10, 'START')).status).toBe(200);
    await edit(code.id, { version: 1, oncePerClient: true }).expect(200);
    expectError((await book(ANNA, 11, 'START')).body, 'PROMO_USED');
  });
});

describe('"How many times in total"', () => {
  it.each(['held', 'expired'] as const)(
    'ignores a timed-out hold with a saved code (status %s) for both limits and the salon count',
    async (status) => {
      const [code] = (await save({ maxUses: 1, oncePerClient: true }).expect(201)).body;
      const plain = await book(ANNA, 9);
      const { customerId } = await ctx.prisma.appointment.findUniqueOrThrow({
        where: { id: plain.body.appointment.id },
      });
      const stale = await hold(10);
      // A quote alone does not save a code. Model a hold that already carries its snapshot.
      await ctx.prisma.appointment.update({
        where: { id: stale.holdId },
        data: {
          status,
          holdExpiresAt: new Date(Date.now() - 1000),
          customerId,
          promoCodeId: code.id,
          promoCodeText: code.code,
          promoPercent: 20,
          promoDiscountGrosze: 1600,
          discountGrosze: 1600,
        },
      });
      expect.soft((await codes())[0]!.uses).toBe(0);
      expect.soft((await preview(await hold(11))).status).toBe(200);
      expect((await book(ANNA, 12, 'START')).status).toBe(200);
      expect((await codes())[0]!.uses).toBe(1);
      expectError((await book(BASIA, 13, 'START')).body, 'PROMO_USED_UP');
    },
  );

  it('refuses the code once used up, shows the count, and a cancelled visit frees a use', async () => {
    await save({ maxUses: 2 }).expect(201);
    const first = await book(ANNA, 10, 'START');
    expect(first.status).toBe(200);
    expect((await codes())[0]).toMatchObject({ uses: 1, maxUses: 2 });
    expect((await book(BASIA, 11, 'START')).status).toBe(200);
    expect((await codes())[0]).toMatchObject({ uses: 2, maxUses: 2 });
    // Told at the check before booking, and at booking itself.
    const h = await hold(12);
    const asked = await preview(h).expect(409);
    expectError(asked.body, 'PROMO_USED_UP');
    expect(asked.body.error.message).toBe('This code has been used up');
    expectError((await book(CELINA, 13, 'START')).body, 'PROMO_USED_UP');
    expect(await ctx.prisma.appointment.count({ where: { status: 'confirmed' } })).toBe(2);
    await cancel(first);
    expect((await codes())[0]).toMatchObject({ uses: 1, maxUses: 2 });
    expect((await preview(h)).status).toBe(200);
    expect((await book(CELINA, 14, 'START')).status).toBe(200);
    expectError((await book(ANNA, 15, 'START')).body, 'PROMO_USED_UP');
  });

  it('a missed visit keeps its use', async () => {
    await save({ maxUses: 1 }).expect(201);
    const booked = await book(ANNA, 10, 'START');
    const endAt = new Date(Date.now() - 60_000);
    await ctx.prisma.appointment.update({
      where: { id: booked.body.appointment.id },
      data: { status: 'no_show', startAt: new Date(endAt.getTime() - 30 * 60_000), endAt },
    });
    expectError((await book(BASIA, 11, 'START')).body, 'PROMO_USED_UP');
    expect((await codes())[0]).toMatchObject({ uses: 1, maxUses: 1 });
  });

  it('may be set below what is already used (the code is then used up) and raised again', async () => {
    const [code] = (await save({ maxUses: 5 }).expect(201)).body;
    expect((await book(ANNA, 10, 'START')).status).toBe(200);
    expect((await book(BASIA, 11, 'START')).status).toBe(200);
    const [lower] = (await edit(code.id, { version: 1, maxUses: 1 }).expect(200)).body;
    expect(lower).toMatchObject({ uses: 2, maxUses: 1, status: 'active' });
    expectError((await book(CELINA, 12, 'START')).body, 'PROMO_USED_UP');
    // The visits that have the code keep it.
    expect(await ctx.prisma.appointment.count({ where: { promoCodeId: code.id } })).toBe(2);
    await edit(code.id, { version: 2, maxUses: null }).expect(200);
    expect((await book(CELINA, 13, 'START')).status).toBe(200);
  });

  it('the last use goes to exactly one of two clients booking at the same moment', async () => {
    await save({ maxUses: 3 }).expect(201);
    expect((await book(ANNA, 9, 'START')).status).toBe(200);
    expect((await book(BASIA, 10, 'START')).status).toBe(200);
    const rivals = [
      await ready(CELINA, 11),
      await ready(client(4), 12),
      await ready(client(5), 13),
    ];
    const results = await Promise.all(rivals.map((confirm) => confirm('START')));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    for (const refused of results.filter((r) => r.status === 409))
      expectError(refused.body, 'PROMO_USED_UP');
    expect((await codes())[0]).toMatchObject({ uses: 3, maxUses: 3 });
    // The refused bookings were rolled back whole: no visit without its discount.
    expect(await ctx.prisma.appointment.count({ where: { status: 'confirmed' } })).toBe(3);
    expect(
      await ctx.prisma.appointment.count({ where: { status: 'confirmed', promoCodeId: null } }),
    ).toBe(0);
  });

  it('holds when the code is added to visits already booked, at the same moment', async () => {
    await save({ maxUses: 1 }).expect(201);
    const visits = [];
    for (const [i, who] of [ANNA, BASIA].entries()) {
      const booked = await book(who, 10 + i);
      visits.push({ auth: await signIn(who), id: booked.body.appointment.id as string });
    }
    const results = await Promise.all(
      visits.map((v) =>
        ctx
          .http()
          .put('/v1/client/appointments/' + v.id + '/promo-code')
          .set(v.auth)
          .send({ code: 'START' }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expectError(results.find((r) => r.status === 409)!.body, 'PROMO_USED_UP');
    expect((await codes())[0]).toMatchObject({ uses: 1, maxUses: 1 });
  });
});
