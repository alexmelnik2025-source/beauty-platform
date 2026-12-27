import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { unsubscribeToken } from '../src/booking/rebook-reminder';
import { OutboxService, POINTS_EXPIRING } from '../src/booking/outbox.service';
import { LoyaltyExpiryService } from '../src/loyalty/loyalty-expiry.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Task 10f, part 1: points past their date leave the balance, the earliest first. */

const TZ = 'Europe/Warsaw';
const DAY_MS = 86_400_000;

let ctx: TestContext;
let expiry: LoyaltyExpiryService;
let owner: SignedInUser;
let orgId: string;
let base: string;
let haircutId: string;
let staffId: string;
let hour = 8;

const POINTS = {
  enabled: true,
  mode: 'points',
  stampsPerVisit: 1,
  pointsPerUnit: 10,
  spendUnitGrosze: 10_000,
  minSpendGrosze: 0,
  validityMonths: 1,
  maxDiscountPercent: 100,
  allowStacking: false,
  marketplaceEnabled: false,
} as const;

beforeAll(async () => {
  ctx = await createTestApp();
  expiry = ctx.app.get(LoyaltyExpiryService);
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  hour = 8;
  owner = await signUp(ctx, 'owner@example.com');
  const created = await createOrgWithLocation(ctx, owner, 'Barber');
  orgId = created.orgId;
  base = `/v1/organizations/${orgId}/locations/${created.locationId}`;
  haircutId = (
    await ctx
      .http()
      .post(`${base}/services`)
      .set(owner.auth)
      .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
      .expect(201)
  ).body.id;
  staffId = (
    await ctx
      .http()
      .post(`${base}/staff`)
      .set(owner.auth)
      .send({ displayName: 'Kasia', serviceIds: [haircutId] })
      .expect(201)
  ).body.id;
  await saveProgram({});
});

const loyalty = () => `/v1/organizations/${orgId}/loyalty`;

async function saveProgram(changes: object): Promise<void> {
  const current = await ctx.http().get(`${loyalty()}/program`).set(owner.auth).expect(200);
  await ctx
    .http()
    .put(`${loyalty()}/program`)
    .set(owner.auth)
    .send({ ...POINTS, ...changes, version: current.body.version })
    .expect(200);
}

/** A client card (from a booked visit). */
async function client(email = 'jan@example.com'): Promise<string> {
  const day = addDays(localToday(Date.now(), TZ), 2);
  const start = new Date(zonedToInstant(day, hour++ * 60, TZ));
  const res = await ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({
      serviceId: haircutId,
      staffId,
      start: start.toISOString(),
      allowOutsideHours: true,
      customer: { name: 'Jan Nowak', phone: '+48600000002', email },
    })
    .expect(201);
  return res.body.customer.id;
}

const add = (customerId: string, points: number) =>
  ctx
    .http()
    .post(`${loyalty()}/accounts/${customerId}/adjustments`)
    .set(owner.auth)
    .send({ points, reason: 'Karta papierowa' })
    .expect(201);

async function spend(customerId: string, cost: number): Promise<string> {
  const reward = await ctx
    .http()
    .post(`${loyalty()}/rewards`)
    .set(owner.auth)
    .send({ name: `Rabat ${cost}`, kind: 'discount_percent', discountPercent: 10, cost })
    .expect(201);
  const coupon = await ctx
    .http()
    .post(`${loyalty()}/accounts/${customerId}/redemptions`)
    .set(owner.auth)
    .send({ rewardId: reward.body.id })
    .expect(201);
  return coupon.body.id;
}

const account = async (customerId: string) =>
  (await ctx.http().get(`${loyalty()}/accounts/${customerId}`).set(owner.auth).expect(200)).body;

const inDays = (days: number) => new Date(Date.now() + days * DAY_MS);

async function datedBalance(customerId: string, credits: [string, number][], reservedGrosze = 0) {
  const program = await ctx.prisma.loyaltyProgram.findUniqueOrThrow({
    where: { organizationId: orgId },
  });
  let balance = 0;
  const create = credits.map(([date, points], index) => ({
    type: 'adjust' as const,
    points,
    balanceAfter: (balance += points),
    expiresAt: new Date(date),
    dedupeKey: `credit:${index}`,
    note: 'Imported balance',
  }));
  return ctx.prisma.loyaltyAccount.create({
    data: { customerId, programId: program.id, balance, reservedGrosze, transactions: { create } },
  });
}

async function myBonuses() {
  await ctx.http().post('/v1/client/auth/code').send({ email: 'jan@example.com' }).expect(202);
  const code = ctx.mail.lastTo('jan@example.com')!.text.match(/\b(\d{6})\b/)![1];
  const session = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email: 'jan@example.com', code, clientType: 'mobile' })
    .expect(200);
  return ctx
    .http()
    .get('/v1/client/loyalty')
    .set({ Authorization: `Bearer ${session.body.token}` })
    .expect(200);
}

describe('points past their date', () => {
  it('does not count an old payment against credit issued later with an earlier deadline', async () => {
    const jan = await client();
    await saveProgram({ validityMonths: null });
    await add(jan, 50);
    await spend(jan, 40);
    await saveProgram({ validityMonths: 1 });
    await add(jan, 30);
    expect((await expiry.run(inDays(32))).points).toBe(3000);
    expect((await account(jan)).balance).toBe(10);
  });

  it('leave the balance once, after what was spent', async () => {
    const jan = await client();
    await add(jan, 50);
    await add(jan, 30);
    await spend(jan, 40);

    expect(await expiry.run(inDays(27))).toMatchObject({ accounts: 0, points: 0 });
    expect(await expiry.run(inDays(32))).toMatchObject({ accounts: 1, points: 4000 });
    // Running again (or on another server) takes nothing more.
    expect(await expiry.run(inDays(32))).toMatchObject({ accounts: 0, points: 0 });

    const acc = await account(jan);
    expect(acc.balance).toBe(0);
    expect(acc.transactions[0]).toMatchObject({ type: 'expire', points: -40, balanceAfter: 0 });
  });

  it('the earliest points go first; later ones wait for their own date', async () => {
    const jan = await client();
    await add(jan, 50); // expires in 30 days
    await saveProgram({ validityMonths: 2 });
    await add(jan, 30); // expires in 60 days
    await spend(jan, 20); // taken from the 50 that expire first

    expect(await expiry.run(inDays(32))).toMatchObject({ accounts: 1, points: 3000 });
    expect((await account(jan)).balance).toBe(30);
    expect(await expiry.run(inDays(63))).toMatchObject({ accounts: 1, points: 3000 });
    expect((await account(jan)).balance).toBe(0);
  });

  it('a cancelled coupon gives its points back; they can still expire', async () => {
    const jan = await client();
    await add(jan, 50);
    const coupon = await spend(jan, 40);
    await ctx
      .http()
      .post(`${loyalty()}/coupons/${coupon}/cancel`)
      .set(owner.auth)
      .send({ version: 1 })
      .expect(200);
    expect(await expiry.run(inDays(32))).toMatchObject({ accounts: 1, points: 5000 });
  });

  it('points without a date and other clients are left alone', async () => {
    const jan = await client();
    const ewa = await client('ewa@example.com');
    await add(jan, 20);
    await saveProgram({ validityMonths: null });
    await add(ewa, 20);
    expect(await expiry.run(inDays(400))).toMatchObject({ accounts: 1, points: 2000 });
    expect((await account(jan)).balance).toBe(0);
    expect((await account(ewa)).balance).toBe(20);
  });

  it('both cards exclude expired bonuses before the hourly job, even with a hold', async () => {
    const jan = await client();
    await datedBalance(
      jan,
      [
        [inDays(-1).toISOString(), 2000],
        [inDays(10).toISOString(), 3000],
      ],
      1000,
    );
    await ctx
      .http()
      .post(`${loyalty()}/rewards`)
      .set(owner.auth)
      .send({ name: 'Rabat', kind: 'discount_percent', discountPercent: 10, cost: 25 })
      .expect(201);
    const mine = await myBonuses();
    const card = await account(jan);
    expect([card.balance, mine.body.items[0].balance]).toEqual([20, 20]);
    expect(mine.body.items[0].rewards[0].missing).toBe(5);
    expect((await expiry.run()).points).toBe(2000);
    expect((await account(jan)).balance).toBe(20);
  });

  it('a manual debit cannot use expired credit before the hourly job', async () => {
    const jan = await client();
    await datedBalance(jan, [
      [inDays(-1).toISOString(), 2000],
      [inDays(10).toISOString(), 3000],
    ]);
    await ctx
      .http()
      .post(`${loyalty()}/accounts/${jan}/adjustments`)
      .set(owner.auth)
      .send({ points: -31, reason: 'Correction' })
      .expect(409);
    await add(jan, -10);
    expect((await account(jan)).balance).toBe(20);
    expect((await expiry.run()).points).toBe(0);
  });

  it('the client sees the expiry in "Moje bonusy" history', async () => {
    const jan = await client();
    await add(jan, 20);
    await expiry.run(inDays(32));
    const mine = await myBonuses();
    expect(mine.body.items[0].balance).toBe(0);
    expect(mine.body.items[0].history[0]).toMatchObject({ type: 'expire', points: -20 });
  });

  it('a week before, the client gets one email from the salon', async () => {
    const jan = await client();
    await add(jan, 50);
    await spend(jan, 20);
    expect((await expiry.run(inDays(19))).warned).toBe(0);
    expect((await expiry.run(inDays(25))).warned).toBe(1);
    // Once for each date, however often the job runs.
    expect((await expiry.run(inDays(26))).warned).toBe(0);
    await ctx.app.get(OutboxService).drain();
    const mail = ctx.mail.lastTo('jan@example.com');
    expect(mail?.subject).toBe('Twoje bonusy wkrótce wygasną');
    expect(mail?.text).toContain('W Barber Centrum masz');
    expect(mail?.text).toMatch(/30(?:,00)?\s*zł bonusów/);
  });

  it('warns once per Warsaw date for only the unspent amount expiring that day', async () => {
    const jan = await client();
    await datedBalance(jan, [
      ['2032-01-03T22:30:00Z', 1000], // 23:30 in Warsaw, already spent
      ['2032-01-03T23:30:00Z', 2000], // 00:30 on January 4
      ['2032-01-04T20:00:00Z', 3000],
      ['2032-01-04T23:30:00Z', 4000], // January 5
    ]);
    await spend(jan, 15);
    const now = new Date('2032-01-01T10:00:00Z');
    const runs = await Promise.all([expiry.run(now), expiry.run(now)]);
    expect(runs[0].warned + runs[1].warned).toBe(2);
    await ctx.app.get(OutboxService).drain();
    const warnings = ctx.mail
      .allTo('jan@example.com')
      .filter((m) => m.subject === 'Twoje bonusy wkrótce wygasną');
    expect(warnings.map((m) => m.text)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/45,00\s*zł.*4 stycznia 2032/),
        expect.stringMatching(/40,00\s*zł.*5 stycznia 2032/),
      ]),
    );
    expect((await expiry.run(new Date('2032-01-04T00:00:00Z'))).warned).toBe(0);
  });

  it('leaves holds out of the warning and expires only the available balance at the deadline', async () => {
    const jan = await client();
    const row = await datedBalance(jan, [['2032-01-03T23:30:00Z', 5000]], 3000);
    expect((await expiry.run(new Date('2032-01-01T12:00:00Z'))).warned).toBe(1);
    await ctx.app.get(OutboxService).drain();
    expect(ctx.mail.lastTo('jan@example.com')?.text).toMatch(/20,00\s*zł.*4 stycznia 2032/);
    expect((await expiry.run(new Date('2032-01-03T23:29:59.999Z'))).points).toBe(0);
    expect((await expiry.run(new Date('2032-01-03T23:30:00Z'))).points).toBe(2000);
    expect(await ctx.prisma.loyaltyAccount.findUnique({ where: { id: row.id } })).toMatchObject({
      balance: 3000,
      reservedGrosze: 3000,
    });
  });

  it('no email when the program is off or the points were spent', async () => {
    const jan = await client();
    await add(jan, 20);
    await spend(jan, 20);
    expect((await expiry.run(inDays(25))).warned).toBe(0);
    const ewa = await client('ewa@example.com');
    await add(ewa, 20);
    await saveProgram({ enabled: false });
    expect((await expiry.run(inDays(25))).warned).toBe(0);
  });
});

describe('expiry warning retries', () => {
  const now = new Date('2032-01-01T10:00:00Z');
  const deadline = '2032-01-03T23:30:00.000Z';
  const warnings = () =>
    ctx.mail.allTo('jan@example.com').filter((m) => m.subject === 'Twoje bonusy wkrótce wygasną');

  it.each(['pending', 'sent'] as const)(
    'recognizes a %s UTC key without hiding the previous Warsaw day',
    async (status) => {
      const { id } = await datedBalance(await client(), [
        ['2032-01-03T17:00:00Z', 1000],
        [deadline, 2000],
      ]);
      await ctx.prisma.notificationOutbox.create({
        data: {
          type: POINTS_EXPIRING,
          dedupeKey: `${POINTS_EXPIRING}:${id}:2032-01-03`,
          payload: { accountId: id, points: 2000, expiresAt: deadline },
          status,
          sentAt: status === 'sent' ? now : null,
        },
      });
      expect((await expiry.run(now)).warned).toBe(1);
      await ctx.app.get(OutboxService).drain();
      expect(warnings().map((m) => m.text)).toContainEqual(
        expect.stringMatching(/10,00\s*zł.*3 stycznia 2032/),
      );
      expect(warnings()).toHaveLength(status === 'sent' ? 1 : 2);
      expect((await expiry.run(now)).warned).toBe(0);
    },
  );

  it('queues once on two servers and recognizes the same deadline after time zone changes', async () => {
    await datedBalance(await client(), [[deadline, 2000]]);
    const other = await createTestApp();
    try {
      const runs = await Promise.all([
        expiry.run(now),
        other.app.get(LoyaltyExpiryService).run(now),
      ]);
      expect(runs.map((r) => r.warned).sort()).toEqual([0, 1]);
    } finally {
      await other.app.close();
    }
    await ctx.prisma.location.updateMany({
      where: { organizationId: orgId },
      data: { timezone: 'America/New_York' },
    });
    expect((await expiry.run(now)).warned).toBe(0);
    await ctx.app.get(OutboxService).drain();
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]?.text).toMatch(/20,00\s*zł.*3 stycznia 2032/);
    await ctx.prisma.location.updateMany({
      where: { organizationId: orgId },
      data: { timezone: TZ },
    });
    expect((await expiry.run(now)).warned).toBe(0);
  });

  it('does not repeat part of a sent daily total when a time zone change splits the day', async () => {
    await datedBalance(await client(), [
      [deadline, 2000],
      ['2032-01-04T20:00:00Z', 1000],
    ]);
    expect((await expiry.run(now)).warned).toBe(1);
    await ctx.app.get(OutboxService).drain();
    expect(warnings()[0]?.text).toMatch(/30,00\s*zł.*4 stycznia 2032/);
    await ctx.prisma.location.updateMany({
      where: { organizationId: orgId },
      data: { timezone: 'America/New_York' },
    });
    expect((await expiry.run(now)).warned).toBe(0);
    await ctx.app.get(OutboxService).drain();
    expect(warnings()).toHaveLength(1);
  });

  it.each([5, 20])(
    'refreshes the queued amount after spending %i even with later credit',
    async (cost) => {
      const jan = await client();
      await datedBalance(jan, [
        [deadline, 2000],
        ['2032-02-01T12:00:00Z', 5000],
      ]);
      expect((await expiry.run(now)).warned).toBe(1);
      await spend(jan, cost);
      expect((await expiry.run(now)).warned).toBe(0);
      await ctx.app.get(OutboxService).drain();
      expect(warnings()).toHaveLength(cost === 20 ? 0 : 1);
      if (cost === 5) expect(warnings()[0]?.text).toMatch(/15,00\s*zł.*4 stycznia 2032/);
    },
  );

  it('can warn about returned credit if the original warning was skipped before delivery', async () => {
    const jan = await client();
    await datedBalance(jan, [[deadline, 2000]]);
    expect((await expiry.run(now)).warned).toBe(1);
    const coupon = await spend(jan, 20);
    await expiry.run(now);
    await ctx.app.get(OutboxService).drain();
    expect(warnings()).toHaveLength(0);
    await ctx
      .http()
      .post(`${loyalty()}/coupons/${coupon}/cancel`)
      .set(owner.auth)
      .send({ version: 1 })
      .expect(200);
    await expiry.run(now);
    await ctx.app.get(OutboxService).drain();
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]?.text).toMatch(/20,00\s*zł.*4 stycznia 2032/);
  });

  it.each([true, false])('honours unsubscribe (already queued: %s)', async (queued) => {
    const jan = await client();
    await datedBalance(jan, [[deadline, 2000]]);
    await ctx.prisma.consentRecord.create({
      data: { customerId: jan, type: 'marketing', granted: true, version: 'v1' },
    });
    if (queued) expect((await expiry.run(now)).warned).toBe(1);
    const token = unsubscribeToken(process.env.JWT_ACCESS_SECRET!, jan);
    await ctx.http().post('/v1/public/unsubscribe').send({ token }).expect(200);
    expect((await expiry.run(now)).warned).toBe(0);
    await ctx.app.get(OutboxService).drain();
    expect(warnings()).toHaveLength(0);
  });

  // The hourly job corrects the queue; these change something after its last run.
  describe('what changed between the last hourly run and the sending', () => {
    const later = ['2032-02-01T12:00:00Z', 5000] as [string, number];
    const drain = () => ctx.app.get(OutboxService).drain();

    it.each([
      [5, /15,00\s*zł.*4 stycznia 2032/],
      [20, null],
    ])('spending %i: only what still expires then is named', async (cost, text) => {
      const jan = await client();
      await datedBalance(jan, [[deadline, 2000], later]);
      expect((await expiry.run(now)).warned).toBe(1);
      await spend(jan, cost);
      await drain();
      expect(warnings().map((m) => m.text)).toEqual(text ? [expect.stringMatching(text)] : []);
    });

    it('bonuses given back after the warning was skipped are warned about again', async () => {
      const jan = await client();
      await datedBalance(jan, [[deadline, 2000]]);
      expect((await expiry.run(now)).warned).toBe(1);
      const coupon = await spend(jan, 20);
      await drain();
      expect(warnings()).toEqual([]);
      const cancel = ctx.http().post(`${loyalty()}/coupons/${coupon}/cancel`).set(owner.auth);
      await cancel.send({ version: 1 }).expect(200);
      expect((await expiry.run(now)).warned).toBe(1);
      await drain();
      expect(warnings()).toHaveLength(1);
    });

    it('bonuses held for a booked visit are not named', async () => {
      const { id } = await datedBalance(await client(), [[deadline, 2000]]);
      expect((await expiry.run(now)).warned).toBe(1);
      await ctx.prisma.loyaltyAccount.update({ where: { id }, data: { reservedGrosze: 2000 } });
      await drain();
      expect(warnings()).toEqual([]);
    });

    it('a date that passed while the mail waited', async () => {
      const past = new Date(Date.now() - 60_000).toISOString();
      const { id } = await datedBalance(await client(), [[past, 2000], later]);
      await ctx.prisma.notificationOutbox.create({
        data: {
          type: POINTS_EXPIRING,
          dedupeKey: `${POINTS_EXPIRING}:${id}:${past}`,
          payload: { accountId: id, points: 2000, expiresAt: past, through: past },
        },
      });
      await drain();
      expect(warnings()).toEqual([]);
    });

    it.each(['unsubscribed', 'was erased'])('the client %s', async (what) => {
      const jan = await client();
      await datedBalance(jan, [[deadline, 2000]]);
      expect((await expiry.run(now)).warned).toBe(1);
      if (what === 'unsubscribed')
        await ctx.prisma.consentRecord.create({
          data: { customerId: jan, type: 'marketing', granted: false, version: 'v1' },
        });
      else
        await ctx.prisma.customer.update({
          where: { id: jan },
          data: { anonymizedAt: new Date() },
        });
      await drain();
      expect(warnings()).toEqual([]);
    });
  });

  it('skips an erased client and rejects changes from another salon', async () => {
    const jan = await ctx.prisma.customer.create({
      data: { organizationId: orgId, name: 'Jan', phone: '+48600000002', email: 'jan@example.com' },
    });
    const row = await datedBalance(jan.id, [[deadline, 2000]]);
    expect((await expiry.run(now)).warned).toBe(1);
    const stranger = await signUp(ctx, 'stranger@example.com');
    const other = await createOrgWithLocation(ctx, stranger, 'Other');
    for (const salon of [other.orgId, orgId]) {
      await ctx
        .http()
        .post(`/v1/organizations/${salon}/loyalty/accounts/${jan.id}/adjustments`)
        .set(stranger.auth)
        .send({ points: -10, reason: 'Wrong salon' })
        .expect(404);
    }
    expect(await ctx.prisma.loyaltyAccount.findUnique({ where: { id: row.id } })).toEqual(row);
    expect(
      await ctx.prisma.notificationOutbox.count({
        where: { type: POINTS_EXPIRING, status: 'pending' },
      }),
    ).toBe(1);
    await ctx
      .http()
      .post(`/v1/organizations/${orgId}/customers/${jan.id}/anonymize`)
      .set(owner.auth)
      .send({ version: jan.version })
      .expect(200);
    expect((await expiry.run(now)).warned).toBe(0);
    await ctx.app.get(OutboxService).drain();
    expect(warnings()).toHaveLength(0);
  });
});
