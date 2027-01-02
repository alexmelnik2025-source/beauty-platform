import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { quotePromo } from '../src/booking/visit-promo';
import { creditDueBy, LoyaltyLedger } from '../src/loyalty/loyalty-ledger';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let owner: SignedInUser;
let orgId: string, locationId: string, base: string, source: string, target: string;
const phone = '+48600000777';
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'shop@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Test salon'));
  base = '/v1/organizations/' + orgId + '/customers/';
  const data = { organizationId: orgId, phone };
  source = (
    await ctx.prisma.customer.create({
      data: {
        ...data,
        name: 'Ada',
        note: 'Short',
        guardRule: 'phone_only',
        tags: ['VIP', 'new', 'last'],
      },
    })
  ).id;
  target = (
    await ctx.prisma.customer.create({
      data: {
        ...data,
        name: 'Ada B',
        email: 'ada@example.com',
        note: 'Tea',
        tags: ['VIP', '1', '2', '3', '4', '5', '6', '7', '8'],
      },
    })
  ).id;
});

const read = (id = source, user = owner) =>
  ctx
    .http()
    .get(base + id + '/merge')
    .set(user.auth);
const merge = (confirmation: object, user = owner) =>
  ctx
    .http()
    .post(base + source + '/merge')
    .set(user.auth)
    .send(confirmation);
const preview = async () => (await read().expect(200)).body.pairs[0];

it('requires an explicit pair, keeps the email card, moves evidence without opting in and records only ids once', async () => {
  const db = ctx.prisma;
  await db.consentRecord.create({
    data: { customerId: source, type: 'marketing', granted: true, version: 'v1' },
  });
  await db.cancellationGuardRelease.create({ data: { locationId, customerId: source } });
  await db.counterSale.create({
    data: { locationId, customerId: source, createdByUserId: owner.userId, paymentMethod: 'cash' },
  });
  const pair = await preview();
  expect(pair.keep).toMatchObject({ id: target, email: 'ada@example.com', note: 'Tea', visits: 0 });
  expect(pair.move).toMatchObject({ id: source, note: 'Short', visits: 0 });
  expect((await read(target).expect(200)).body.pairs[0].keep.id).toBe(target);
  expect(await db.customer.count()).toBe(2);
  const responses = await Promise.all([merge(pair.confirmation), merge(pair.confirmation)]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await db.customer.findMany()).toEqual([
    expect.objectContaining({
      id: target,
      note: 'Tea\nShort',
      tags: ['VIP', '1', '2', '3', '4', '5', '6', '7', '8', 'new'],
      guardRule: 'phone_only',
      version: 2,
    }),
  ]);
  expect(await db.counterSale.count({ where: { customerId: target } })).toBe(1);
  expect(await db.cancellationGuardRelease.count({ where: { customerId: target } })).toBe(1);
  expect(await db.consentRecord.count({ where: { customerId: target, granted: true } })).toBe(1);
  expect(
    (
      await ctx
        .http()
        .get(base + target)
        .set(owner.auth)
        .expect(200)
    ).body.marketingConsent,
  ).toBe(false);
  expect(await db.auditLog.findMany({ where: { action: 'customer.merged' } })).toEqual([
    expect.objectContaining({
      actorUserId: owner.userId,
      entityId: target,
      metadata: { sourceId: source },
    }),
  ]);
});

async function visit(customerId: string, branch = locationId) {
  const service = await ctx.prisma.service.create({
    data: { locationId: branch, name: 'Cut', durationMinutes: 30, priceGrosze: 10000 },
  });
  const staff = await ctx.prisma.staffMember.create({
    data: { locationId: branch, displayName: 'Ola' },
  });
  const startAt = new Date(Date.now() - 7200000);
  const endAt = new Date(+startAt + 1800000);
  return ctx.prisma.appointment.create({
    data: {
      locationId: branch,
      staffId: staff.id,
      serviceId: service.id,
      customerId,
      startAt,
      endAt,
      blockedUntil: endAt,
      source: 'online',
      bookedInApp: true,
      status: 'completed',
      priceGrosze: 10000,
      durationMinutes: 30,
      bufferMinutes: 0,
    },
  });
}

it('keeps spend allocation before a transfer, all currencies, reservations, coupons, codes and reversal links', async () => {
  const db = ctx.prisma;
  const program = await db.loyaltyProgram.create({
    data: { organizationId: orgId, enabled: true },
  });
  const account = (customerId: string, currency: string, balance: number, reservedGrosze = 0) =>
    db.loyaltyAccount.create({
      data: {
        customerId,
        programId: program.id,
        currency,
        balance,
        reservedGrosze,
        lifetimeEarned: 1000,
      },
    });
  const a = await account(source, 'PLN', 700, 100);
  const b = await account(target, 'PLN', 1000, 200);
  await account(source, 'EUR', 580);
  const early = new Date(Date.now() + 86400000);
  const late = new Date(+early + 86400000);
  const grant = (accountId: string, expiresAt: Date) =>
    db.loyaltyTransaction.create({
      data: {
        accountId,
        type: 'earn',
        points: 1000,
        balanceAfter: 1000,
        dedupeKey: 'earn:' + accountId,
        expiresAt,
      },
    });
  await grant(b.id, early);
  await grant(a.id, late);
  const spent = await db.loyaltyTransaction.create({
    data: { accountId: a.id, type: 'redeem', points: -300, balanceAfter: 700, dedupeKey: 'debit' },
  });
  const reward = await db.loyaltyReward.create({
    data: {
      programId: program.id,
      name: 'Gift',
      kind: 'discount_percent',
      discountPercent: 5,
      cost: 300,
    },
  });
  const coupon = await db.loyaltyCoupon.create({
    data: {
      accountId: a.id,
      rewardId: reward.id,
      redeemTransactionId: spent.id,
      cost: 300,
      kind: 'discount_percent',
      discountPercent: 5,
      name: 'Gift',
      code: 'TEST1234',
    },
  });
  await db.referralCode.createMany({
    data: [source, target].map((customerId, i) => ({
      organizationId: orgId,
      customerId,
      code: 'REF' + i,
    })),
  });
  const pair = await preview();
  expect(pair.move.bonuses).toEqual([
    { currency: 'EUR', balance: 580 },
    { currency: 'PLN', balance: 700 },
  ]);
  await merge(pair.confirmation).expect(200);
  expect(await db.loyaltyAccount.findMany({ orderBy: { currency: 'asc' } })).toMatchObject([
    { customerId: target, currency: 'EUR', balance: 580 },
    {
      id: b.id,
      customerId: target,
      currency: 'PLN',
      balance: 1700,
      lifetimeEarned: 2000,
      reservedGrosze: 300,
    },
  ]);
  expect(await creditDueBy(db, b.id, 1700, early)).toBe(1000);
  expect(await creditDueBy(db, b.id, 1700, late)).toBe(1700);
  expect(await db.loyaltyCoupon.findUnique({ where: { id: coupon.id } })).toMatchObject({
    accountId: b.id,
    redeemTransactionId: spent.id,
  });
  expect(
    await db.loyaltyTransaction.findUnique({ where: { dedupeKey: 'merge-in:' + a.id } }),
  ).toMatchObject({ accountId: b.id, points: 700, balanceAfter: 1700 });
  expect(
    await db.referralCode.findUnique({ where: { customerId: target }, include: { aliases: true } }),
  ).toMatchObject({ code: 'REF1', aliases: [{ code: 'REF0' }] });
  await db.referralSettings.create({ data: { organizationId: orgId, enabled: true } });
  const friend = await db.customer.create({
    data: { organizationId: orgId, name: 'Jan', phone: '+48600000999' },
  });
  const guestVisit = await visit(friend.id);
  const location = await db.location.findUniqueOrThrow({ where: { id: locationId } });
  for (const code of ['REF0', 'REF1']) {
    expect(await quotePromo(db, { ...guestVisit, location }, code)).toMatchObject({
      code,
      referral: true,
      discountGrosze: 1500,
    });
  }
  await db.$transaction((tx) =>
    ctx.app
      .get(LoyaltyLedger)
      .cancelCoupon(tx, { ...coupon, accountId: b.id }, coupon.version, owner.userId),
  );
  expect(await creditDueBy(db, b.id, 2000, early)).toBe(1000);
  expect(await creditDueBy(db, b.id, 2000, late)).toBe(2000);
  await expect(
    db.loyaltyTransaction.update({ where: { id: spent.id }, data: { points: -1 } }),
  ).rejects.toThrow();
});

it('limits both endpoints to active management and both cards to the manager’s branch', async () => {
  const user = await signUp(ctx, 'team@example.com');
  const { confirmation } = await preview();
  const deny = async (status: number) => {
    await read(source, user).expect(status);
    await merge(confirmation, user).expect(status);
  };
  await deny(404);
  const member = await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: user.userId,
      role: 'staff',
      locations: { create: { locationId } },
    },
  });
  await deny(403);
  const where = { id: member.id };
  await ctx.prisma.membership.update({
    where,
    data: {
      staffAccess: 'specialist_pro',
      permissionOverrides: {
        viewClientContacts: true,
        viewClientNotes: true,
        editClientNotes: true,
        frontDesk: true,
      },
    },
  });
  await deny(403);
  await ctx.prisma.membership.update({ where, data: { staffAccess: 'reception' } });
  await deny(403);
  await ctx.prisma.membership.update({ where, data: { role: 'manager' } });
  const old = await visit(source);
  const other = await ctx.prisma.location.create({
    data: {
      organizationId: orgId,
      country: 'PL',
      name: 'Second',
      addressLine: 'Street 1',
      city: 'City',
      postalCode: '00-001',
      slug: 'second-test',
    },
  });
  const second = await visit(target, other.id);
  expect((await read(source, user).expect(200)).body.pairs).toEqual([]);
  await merge(confirmation, user).expect(409);
  await ctx.prisma.membershipLocation.create({
    data: { membershipId: member.id, locationId: other.id },
  });
  await ctx.prisma.recommendation.create({
    data: {
      appointmentId: old.id,
      staffId: old.staffId,
      customerId: source,
      recipientHash: 'test',
    },
  });
  const voucher = await ctx.prisma.giftVoucher.create({
    data: { locationId, code: 'ABCD2323', amountGrosze: 5000, balanceGrosze: 4000 },
  });
  await ctx.prisma.giftVoucherUse.create({
    data: { appointmentId: old.id, voucherId: voucher.id, amountGrosze: 1000 },
  });
  const person = await ctx.prisma.person.create({ data: { email: 'ada@example.com' } });
  await ctx.prisma.giftVoucher.create({
    data: {
      locationId,
      code: 'ABCD2324',
      amountGrosze: 5000,
      balanceGrosze: 5000,
      personId: person.id,
    },
  });
  const pair = (await read(target, user).expect(200)).body.pairs[0];
  expect(pair).toMatchObject({
    keep: { visits: 1, vouchers: 1 },
    move: { visits: 1, vouchers: 1 },
  });
  await ctx.prisma.membership.delete({ where });
  await deny(404);
  await ctx.prisma.membership.create({
    data: {
      organizationId: orgId,
      userId: user.userId,
      role: 'manager',
      locations: { create: [{ locationId }, { locationId: other.id }] },
    },
  });
  await merge(pair.confirmation, user).expect(200);
  expect(
    await ctx.prisma.appointment.count({
      where: { id: { in: [old.id, second.id] }, customerId: target },
    }),
  ).toBe(2);
  expect(await ctx.prisma.recommendation.count({ where: { customerId: target } })).toBe(1);
});

it.each([
  { email: 'different@example.com' },
  { phone: '+48600000778' },
  { anonymizedAt: new Date() },
])('rejects stale or incompatible cards %j', async (data) => {
  const pair = await preview();
  await ctx.prisma.customer.update({ where: { id: source }, data });
  expect((await read(target).expect(200)).body.pairs).toEqual([]);
  await merge(pair.confirmation).expect(409);
  expect(await ctx.prisma.customer.count()).toBe(2);
});

it('does not move another organization’s card even with the same phone', async () => {
  const { orgId: another } = await createOrgWithLocation(ctx, owner, 'Another');
  const foreign = await ctx.prisma.customer.create({
    data: { organizationId: another, name: 'Other', phone },
  });
  const pair = await preview();
  await merge({ ...pair.confirmation, sourceId: foreign.id }).expect(409);
  await ctx
    .http()
    .post(base + target + '/merge')
    .set(owner.auth)
    .send({ ...pair.confirmation, sourceId: foreign.id })
    .expect(409);
  expect(await ctx.prisma.customer.count()).toBe(3);
});

it('serializes a payment and a new visit with a merge without losing a successful write', async () => {
  const db = ctx.prisma;
  const old = await visit(source);
  await db.loyaltyProgram.create({
    data: { organizationId: orgId, enabled: true, cashbackPercent: 5 },
  });
  const pair = await preview();
  const url = '/v1/organizations/' + orgId + '/locations/' + locationId + '/appointments';
  const pay = (version: number) =>
    ctx
      .http()
      .post(url + '/' + old.id + '/payment')
      .set(owner.auth)
      .send({ version, paid: true, method: 'cash' });
  const add = (customerId: string) =>
    ctx
      .http()
      .post(url)
      .set(owner.auth)
      .send({
        customerId,
        staffId: old.staffId,
        serviceId: old.serviceId,
        start: new Date(Math.floor(Date.now() / 300000) * 300000 + 86400000).toISOString(),
        allowOutsideHours: true,
      });
  await db.staffService.create({ data: { staffId: old.staffId, serviceId: old.serviceId } });
  const [payment, created, joined] = await Promise.all([
    pay(old.version),
    add(source),
    merge(pair.confirmation),
  ]);
  expect(joined.status).toBe(200);
  expect([200, 409]).toContain(payment.status);
  expect([201, 404, 409]).toContain(created.status);
  if (payment.status === 409)
    await pay((await db.appointment.findUniqueOrThrow({ where: { id: old.id } })).version).expect(
      200,
    );
  if (created.status !== 201) await add(target).expect(201);
  expect(await db.appointment.count({ where: { customerId: target } })).toBe(2);
  expect(await db.loyaltyAccount.findMany()).toMatchObject([{ customerId: target, balance: 500 }]);
});

it('keeps long notes editable, preserves an existing opt-in and refuses to merge a changed card', async () => {
  const db = ctx.prisma;
  const old = await preview();
  await db.customer.update({
    where: { id: target },
    data: { note: 'a'.repeat(1000), version: { increment: 1 } },
  });
  await db.consentRecord.create({
    data: { customerId: target, type: 'marketing', granted: true, version: 'v1' },
  });
  await merge(old.confirmation).expect(409);
  const { confirmation } = await preview();
  const request = () => merge(confirmation).set('Idempotency-Key', 'merge-duplicate-1');
  await request().expect(200, { id: target });
  await request().expect(200, { id: target });
  const card = (
    await ctx
      .http()
      .get(base + target)
      .set(owner.auth)
      .expect(200)
  ).body;
  expect(card.marketingConsent).toBe(true);
  expect(card.note).toBe('a'.repeat(1000) + '\nShort');
  const edit = (note: string) =>
    ctx
      .http()
      .patch(base + target)
      .set(owner.auth)
      .send({ version: card.version, note });
  await edit(card.note + 'x').expect(400);
  await edit(card.note.replace('Short', 'Long')).expect(200);
  expect(await db.auditLog.count({ where: { action: 'customer.merged' } })).toBe(1);
});
