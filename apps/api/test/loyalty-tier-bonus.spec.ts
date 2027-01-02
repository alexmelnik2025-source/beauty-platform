import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tierBonus } from '../src/loyalty/loyalty-tiers';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Owner 16.12.2026: a tier may give more bonuses, ×1.0–×3.0; never together with a promotion. */

const TZ = 'Europe/Warsaw';
let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;
let base: string;
let serviceId: string;
let staffId: string;
let hour: number;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

const loyalty = () => `/v1/organizations/${orgId}/loyalty`;
const put = (path: string, body: object, auth = owner.auth) =>
  ctx.http().put(`${loyalty()}/${path}`).set(auth).send(body);
const tiers = (...list: object[]) => ({ basis: 'visits', periodDays: 365, tiers: list });
const SILVER = { name: 'Srebro', threshold: 0, discountPercent: 0 };
const GOLD = { name: 'Złoto', threshold: 1, discountPercent: 5 };
const everyDay = (multiplier: number) => ({ rules: [{ name: 'Akcja', multiplier }] });

beforeEach(async () => {
  await resetState(ctx);
  hour = 8;
  owner = await signUp(ctx, 'owner@example.com');
  const created = await createOrgWithLocation(ctx, owner, 'Barber');
  orgId = created.orgId;
  base = `/v1/organizations/${orgId}/locations/${created.locationId}`;
  const service = { name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 20_900 };
  serviceId = (await ctx.http().post(`${base}/services`).set(owner.auth).send(service).expect(201))
    .body.id;
  const person = { displayName: 'Nazar', serviceIds: [serviceId] };
  staffId = (await ctx.http().post(`${base}/staff`).set(owner.auth).send(person).expect(201)).body
    .id;
  await put('program', { version: 0, enabled: true, cashbackPercent: 5 }).expect(200);
});

/** A visit booked in the app that took place yesterday and is not paid yet. */
async function visit(email = 'jan@example.com') {
  const start = new Date(
    zonedToInstant(addDays(localToday(Date.now(), TZ), 2), hour++ * 60, TZ),
  ).toISOString();
  const customer = { name: 'Jan Nowak', phone: '+48600000002', email };
  const booked = await ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({ serviceId, staffId, start, allowOutsideHours: true, customer })
    .expect(201);
  const past = new Date(Date.now() - 86_400_000 - hour * 3_600_000);
  const end = new Date(past.getTime() + 1_800_000);
  await ctx.prisma.appointment.update({
    where: { id: booked.body.id },
    data: { startAt: past, endAt: end, blockedUntil: end, bookedInApp: true, status: 'completed' },
  });
  return { id: booked.body.id as string, customerId: booked.body.customer.id as string };
}

async function pay(id: string, paid = true) {
  const { version } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
  return ctx
    .http()
    .post(`${base}/appointments/${id}/payment`)
    .set(owner.auth)
    .send({ version, paid });
}

const earned = async (appointmentId: string) =>
  (
    await ctx.prisma.loyaltyTransaction.findMany({
      where: { appointmentId },
      orderBy: { id: 'asc' },
    })
  ).map((t) => t.points);
const balance = async (customerId: string) =>
  (await ctx.prisma.loyaltyAccount.findFirst({ where: { customerId } }))?.balance ?? 0;

describe('more bonuses by tier', () => {
  it('multiplies the cashback in whole hundredths, rounded down', () => {
    expect(tierBonus(1045, 15)).toBe(1567);
    expect(tierBonus(1045, 10)).toBe(1045);
    expect(tierBonus(333, 30)).toBe(999);
    expect(tierBonus(1, 19)).toBe(1);
  });

  it('a visit earns by the tier held before it; a tier without it earns as before', async () => {
    await put('tiers', tiers(SILVER, { ...GOLD, bonusTenths: 15 })).expect(200);
    const first = await visit();
    expect((await pay(first.id)).status).toBe(200);
    // Srebro: 5 % of 209 zł. This visit opens Złoto, so only the next one earns by it.
    expect(await earned(first.id)).toEqual([1045]);
    const second = await visit();
    await pay(second.id);
    expect(await earned(second.id)).toEqual([1567]);
    expect(await balance(first.customerId)).toBe(2612);
    const entry = await ctx.prisma.loyaltyTransaction.findFirst({
      where: { appointmentId: second.id },
    });
    expect(entry?.note).toBe('Złoto: 1045 → 1567');
  });

  it('with a promotion the client gets the better of the two, never both', async () => {
    await put('tiers', tiers({ ...SILVER, bonusTenths: 15 })).expect(200);
    await put('bonus-rules', everyDay(2)).expect(200);
    const promoted = await visit();
    await pay(promoted.id);
    expect(await earned(promoted.id)).toEqual([2090]);
    await put('tiers', tiers({ ...SILVER, bonusTenths: 30 })).expect(200);
    const gold = await visit();
    await pay(gold.id);
    expect(await earned(gold.id)).toEqual([3135]);
  });

  it('a payment taken back returns exactly what was given, with the multiplier changed meanwhile', async () => {
    await put('tiers', tiers({ ...SILVER, bonusTenths: 20 })).expect(200);
    const one = await visit();
    await pay(one.id);
    expect(await balance(one.customerId)).toBe(2090);
    await put('tiers', tiers({ ...SILVER, bonusTenths: 30 })).expect(200);
    await pay(one.id, false);
    expect(await earned(one.id)).toEqual([2090, -2090]);
    expect(await balance(one.customerId)).toBe(0);
    // Paid again: by today's rule, once.
    await pay(one.id);
    expect(await balance(one.customerId)).toBe(3135);
  });

  it('two taps on "paid" at once give the bonuses once', async () => {
    await put('tiers', tiers({ ...SILVER, bonusTenths: 20 })).expect(200);
    const one = await visit();
    const statuses = (await Promise.all([pay(one.id), pay(one.id), pay(one.id)])).map(
      (r) => r.status,
    );
    expect(statuses.filter((s) => s === 200).length).toBeGreaterThan(0);
    expect(await earned(one.id)).toEqual([2090]);
  });

  it('only ×1.0–×3.0 in steps of 0.1; an app that does not know the field keeps it', async () => {
    for (const bonusTenths of [9, 31, 12.5, -10])
      await put('tiers', tiers({ ...GOLD, bonusTenths })).expect(400);
    await put('tiers', tiers(SILVER, { ...GOLD, bonusTenths: 12 })).expect(200);
    const saved = await put('tiers', tiers(SILVER, { ...GOLD, threshold: 4 })).expect(200);
    expect(saved.body.tiers.map((t: { bonusTenths: number }) => t.bonusTenths)).toEqual([10, 12]);
  });

  it('another salon neither sees nor changes it, and its clients earn by their own tiers', async () => {
    await put('tiers', tiers({ ...SILVER, bonusTenths: 30 })).expect(200);
    const mine = { orgId, base, serviceId, staffId };
    const stranger = await signUp(ctx, 'other@example.com');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    await ctx.http().get(`${loyalty()}/tiers`).set(stranger.auth).expect(404);
    await put('tiers', tiers(GOLD), stranger.auth).expect(404);
    orgId = other.orgId;
    const theirs = await ctx.http().get(`${loyalty()}/tiers`).set(stranger.auth).expect(200);
    expect(theirs.body.tiers).toEqual([]);
    ({ orgId, base, serviceId, staffId } = mine);
  });

  it('the client sees every tier and what it gives', async () => {
    await put('tiers', tiers(SILVER, { ...GOLD, bonusTenths: 15 })).expect(200);
    await pay((await visit()).id);
    await ctx.http().post('/v1/client/auth/code').send({ email: 'jan@example.com' }).expect(202);
    const code = ctx.mail.lastTo('jan@example.com')!.text.match(/\b(\d{6})\b/)![1];
    const session = await ctx
      .http()
      .post('/v1/client/auth/verify')
      .send({ email: 'jan@example.com', code, clientType: 'mobile' })
      .expect(200);
    const mine = await ctx
      .http()
      .get('/v1/client/loyalty')
      .set({ Authorization: `Bearer ${session.body.token}` })
      .expect(200);
    expect(mine.body.items[0]).toMatchObject({
      tier: { current: { name: 'Złoto', bonusTenths: 15 } },
      tiers: [
        { name: 'Srebro', bonusTenths: 10 },
        { name: 'Złoto', threshold: 1, bonusTenths: 15 },
      ],
    });
  });
});
