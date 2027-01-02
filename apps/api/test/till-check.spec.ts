import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * AU-C3 (owner 08.12.2026): «Kontrola kasy» at «Zamknij kasę» — a warning when the counted cash
 * or the card terminal's total differ from what the visits brought by more than the salon's
 * threshold (10 zł by default), and what the differences of the week add up to. Only a
 * warning: the money, the visits and the till close stay as they were.
 */

let ctx: TestContext;
let owner: SignedInUser;
let kasia: SignedInUser;
let orgId: string;
let locationId: string;
let base: string;
let haircutId: string;
let kasiaStaffId: string;

const TZ = 'Europe/Warsaw';
const DAY = addDays(localToday(Date.now(), TZ), -1);
const at = (hour: number) => new Date(zonedToInstant(DAY, hour * 60, TZ)).toISOString();
/** Monday of DAY's week. */
const MONDAY = addDays(DAY, -((new Date(`${DAY}T00:00:00Z`).getUTCDay() + 6) % 7));

async function walkIn(start: string, paymentMethod: string) {
  const response = await ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({
      serviceId: haircutId,
      staffId: kasiaStaffId,
      start,
      customer: { name: 'Jan Nowak', phone: '+48600000002', email: 'jan@example.com' },
      alreadyHappened: true,
      allowOutsideHours: true,
      paid: true,
      paymentMethod,
    })
    .expect(201);
  await ctx.prisma.appointment.update({
    where: { id: response.body.id },
    data: { paidAt: new Date(start) },
  });
  return response;
}

const check = (auth = owner.auth) =>
  ctx.http().get(`${base}/till-check`).query({ date: DAY }).set(auth);
const card = (countedCardGrosze: number | null, auth = owner.auth) =>
  ctx.http().put(`${base}/till-check/card`).set(auth).send({ date: DAY, countedCardGrosze });
const closeTill = (countedCashGrosze: number) =>
  ctx
    .http()
    .put(`${base}/reports/till-close`)
    .set(owner.auth)
    .send({ date: DAY, countedCashGrosze })
    .expect(200);

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com', 'Anna Właścicielka');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  haircutId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  kasiaStaffId = (
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Kasia', serviceIds: [haircutId] })
      .expect(201)
  ).body.id;
  kasia = await signUp(ctx, 'kasia@example.com');
  await ctx.prisma.membership.create({
    data: {
      userId: kasia.userId,
      organizationId: orgId,
      role: 'staff',
      locations: { create: [{ locationId }] },
    },
  });
});

describe('AU-C3 «Kontrola kasy»', () => {
  it('warns over the threshold, adds the week and changes no money', async () => {
    await walkIn(at(10), 'cash');
    await walkIn(at(11), 'card');
    await walkIn(at(12), 'card');

    const before = await check().expect(200);
    expect(
      registeredResponseSchema('TillCheck').safeParse(before.body).error?.issues ?? [],
    ).toEqual([]);
    expect(before.body).toMatchObject({
      date: DAY,
      thresholdGrosze: 1000,
      cash: { countedGrosze: null, differenceGrosze: null, warning: false },
      card: { expectedGrosze: 16000, countedGrosze: null, warning: false },
    });

    // 5 zł missing in cash: within 10 zł, no warning.
    await closeTill(7500);
    let res = await check().expect(200);
    expect(res.body.cash).toEqual({
      expectedGrosze: 8000,
      countedGrosze: 7500,
      differenceGrosze: -500,
      warning: false,
    });

    // The terminal says 140 zł instead of 160 zł: 20 zł — a warning.
    res = await card(14000).expect(200);
    expect(res.body.card).toEqual({
      expectedGrosze: 16000,
      countedGrosze: 14000,
      differenceGrosze: -2000,
      warning: true,
    });

    // An earlier day of the same week with 15 zł too much in cash.
    if (MONDAY < DAY) {
      await ctx.prisma.tillClose.create({
        data: {
          locationId,
          date: new Date(`${MONDAY}T00:00:00Z`),
          countedCashGrosze: 11500,
          expectedCashGrosze: 10000,
          closedByName: 'Anna',
          closedAt: new Date(),
        },
      });
    }
    res = await check().expect(200);
    const earlier = MONDAY < DAY;
    expect(res.body.week).toEqual({
      from: MONDAY,
      to: DAY,
      cashDifferenceGrosze: earlier ? 1000 : -500,
      cardDifferenceGrosze: -2000,
      countedDays: earlier ? 2 : 1,
      warningDays: earlier ? 2 : 1,
    });

    // A higher threshold: no warnings.
    await ctx.http().put(`${base}/staff-alert-settings`).set(owner.auth).send({
      version: 0,
      tillDifferenceGrosze: 5000,
    });
    res = await check().expect(200);
    expect(res.body).toMatchObject({
      thresholdGrosze: 5000,
      card: { warning: false },
      week: { warningDays: 0 },
    });

    // Only a warning: the till close and the visits are as they were.
    const till = await ctx
      .http()
      .get(`${base}/reports/till-close`)
      .query({ date: DAY })
      .set(owner.auth)
      .expect(200);
    expect(till.body.close).toMatchObject({ countedCashGrosze: 7500, differenceGrosze: -500 });
    const paid = await ctx.prisma.appointment.findMany({ where: { locationId } });
    expect(paid.map((a) => a.priceGrosze)).toEqual([8000, 8000, 8000]);

    // Removing the terminal's total.
    res = await card(null).expect(200);
    expect(res.body.card).toMatchObject({ countedGrosze: null, warning: false });
  });

  it('shows changes after a close without rewriting the original count or weekly difference', async () => {
    const visit = (await walkIn(at(10), 'cash')).body;
    const second = (await walkIn(at(11), 'cash')).body;
    const movement = await ctx
      .http()
      .post(`${base}/reports/till-movements`)
      .set('Idempotency-Key', 'till-check-bank')
      .set(owner.auth)
      .send({ date: DAY, kind: 'out', amountGrosze: 2000, note: 'Bank' })
      .expect(201);
    await closeTill(14000);
    await ctx
      .http()
      .post(`${base}/appointments/${visit.id}/payment`)
      .set(owner.auth)
      .send({ version: visit.version, paid: false })
      .expect(200);
    const checkChange = async (delta: number) => {
      const current = await ctx
        .http()
        .get(`${base}/reports/till-close`)
        .query({ date: DAY })
        .set(owner.auth)
        .expect(200);
      expect(current.body.expectedCashGrosze - current.body.close.expectedCashGrosze).toBe(delta);
      expect(current.body.close).toMatchObject({
        expectedCashGrosze: 14000,
        countedCashGrosze: 14000,
        differenceGrosze: 0,
      });
      expect((await check().expect(200)).body).toMatchObject({
        cash: { expectedGrosze: 14000, countedGrosze: 14000, differenceGrosze: 0 },
        week: { cashDifferenceGrosze: 0 },
      });
    };
    await checkChange(-8000);
    const product = await ctx
      .http()
      .post(`${base}/products`)
      .set(owner.auth)
      .send({ name: 'Wosk', priceGrosze: 3501 })
      .expect(201);
    await ctx
      .http()
      .post(`${base}/appointments/${second.id}/products`)
      .set(owner.auth)
      .send({ productId: product.body.id, quantity: 1 })
      .expect(201);
    await checkChange(-4499);
    await ctx
      .http()
      .delete(`${base}/reports/till-movements/${movement.body.movements[0].id}`)
      .set(owner.auth)
      .expect(200);
    await checkChange(-2499);
    expect((await closeTill(11501)).body.close).toMatchObject({
      expectedCashGrosze: 11501,
      differenceGrosze: 0,
    });
  });

  it('does not expose or overwrite the terminal total through another salon', async () => {
    await card(1234).expect(200);
    const stranger = await signUp(ctx, 'stranger@example.com');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    const path = `/v1/organizations/${other.orgId}/locations/${locationId}/till-check`;
    await ctx.http().get(path).query({ date: DAY }).set(stranger.auth).expect(404);
    await ctx
      .http()
      .put(path + '/card')
      .send({ date: DAY, countedCardGrosze: null })
      .set(stranger.auth)
      .expect(404);
    expect((await check().expect(200)).body.card.countedGrosze).toBe(1234);
  });

  it('owners and managers only, like «Zamknij kasę»', async () => {
    await check(kasia.auth).expect(403);
    await card(100, kasia.auth).expect(403);
    await ctx.http().put(`${base}/till-check/card`).set(owner.auth).send({ date: DAY }).expect(400);
  });
});
