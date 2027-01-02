import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import type { NotificationResponse } from '../src/common/system.responses';
import { addDays } from '../src/scheduling/time';
import { StaffAlertsJobs } from '../src/staff-alerts/staff-alerts.jobs';
import { at, dayAhead } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Task 21 (MVP spec, "client rights"): the salon owner exports everything kept about a
 * client and erases the personal data on request. Erasure keeps the visits for statistics.
 */

const FIVE_MIN = 5 * 60_000;
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

let ctx: TestContext;
let owner: SignedInUser;
let manager: SignedInUser;
let kasia: SignedInUser;
let orgId: string;
let locationId: string;
let base: string;
let customersBase: string;
let haircutId: string;
let staffId: string;
let customerId: string;

/** On a 5-minute mark, `ms` from now. */
const fromNow = (ms: number): string =>
  new Date(Math.floor((Date.now() + ms) / FIVE_MIN) * FIVE_MIN).toISOString();

function expectShape(name: string, body: unknown): void {
  const result = registeredResponseSchema(name).safeParse(body);
  expect(result.error?.issues ?? [], `response does not match ${name}`).toEqual([]);
}

async function member(user: SignedInUser, role: 'manager' | 'staff', locationId: string) {
  return ctx.prisma.membership.create({
    data: {
      userId: user.userId,
      organizationId: orgId,
      role,
      locations: { create: [{ locationId }] },
    },
  });
}

/** A visit two hours ago, booked in the client app, marked as "came". */
async function pastVisit(): Promise<{ id: string; version: number }> {
  const res = await ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({
      serviceId: haircutId,
      staffId,
      start: fromNow(-2 * HOUR),
      customerId,
      note: 'Lubi krótko po bokach',
      alreadyHappened: true,
    })
    .expect(201);
  // Owner's rule 30.11.2026: only a visit confirmed in the client app (signed in) earns.
  await ctx.prisma.appointment.update({ where: { id: res.body.id }, data: { bookedInApp: true } });
  return res.body;
}

async function pastPaidVisit(): Promise<string> {
  const visit = await pastVisit();
  await ctx
    .http()
    .post(`${base}/appointments/${visit.id}/payment`)
    .set(owner.auth)
    .send({ version: visit.version, paid: true })
    .expect(200);
  return visit.id;
}

/** A visit in three days. */
async function futureVisit(): Promise<{ id: string; version: number }> {
  const res = await ctx
    .http()
    .post(`${base}/appointments`)
    .set(owner.auth)
    .send({
      serviceId: haircutId,
      staffId,
      start: fromNow(3 * DAY),
      customerId,
      allowOutsideHours: true,
    })
    .expect(201);
  return { id: res.body.id, version: res.body.version };
}

const card = (auth = owner.auth) => ctx.http().get(`${customersBase}/${customerId}`).set(auth);

const anonymize = (version: number, auth = owner.auth) =>
  ctx.http().post(`${customersBase}/${customerId}/anonymize`).set(auth).send({ version });

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
  base = `/v1/organizations/${orgId}/locations/${locationId}`;
  customersBase = `/v1/organizations/${orgId}/customers`;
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
  manager = await signUp(ctx, 'manager@example.com');
  await member(manager, 'manager', locationId);
  kasia = await signUp(ctx, 'kasia@example.com');
  await member(kasia, 'staff', locationId);
  await ctx.prisma.staffMember.update({ where: { id: staffId }, data: { userId: kasia.userId } });
  await ctx
    .http()
    .put(`/v1/organizations/${orgId}/loyalty/program`)
    .set(owner.auth)
    .send({
      enabled: true,
      mode: 'points',
      stampsPerVisit: 1,
      pointsPerUnit: 10,
      spendUnitGrosze: 1000,
      minSpendGrosze: 0,
      pointsValidityDays: 365,
      maxDiscountPercent: 50,
      allowStacking: false,
      marketplaceEnabled: false,
      version: 0,
    })
    .expect(200);
  customerId = (
    await ctx
      .http()
      .post(customersBase)
      .set(owner.auth)
      .send({
        name: 'Jan Nowak',
        phone: '+48600000002',
        email: 'jan@example.com',
        note: 'Alergia na lateks',
        tags: ['stały'],
      })
      .expect(201)
  ).body.id;
});

describe('client data export (GDPR access request)', () => {
  it('the owner downloads client data without internal notes or tags as a JSON file', async () => {
    await pastPaidVisit();
    const res = await ctx.http().get(`${customersBase}/${customerId}/export`).set(owner.auth);
    expect(res.status).toBe(200);
    expectShape('CustomerExport', res.body);
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="client-${customerId}.json"`,
    );
    expect(res.body).toMatchObject({
      salon: { name: 'Barber' },
      client: {
        name: 'Jan Nowak',
        phone: '+48600000002',
        email: 'jan@example.com',
      },
    });
    expect(res.body.client).not.toHaveProperty('note');
    expect(res.body.client).not.toHaveProperty('tags');
    expect(res.text).not.toContain('Alergia na lateks');
    expect(res.text).not.toContain('stały');
    expect(res.body.visits).toHaveLength(1);
    expect(res.body.visits[0]).toMatchObject({
      service: 'Strzyżenie',
      specialist: 'Kasia',
      status: 'completed',
      priceGrosze: 8000,
      currency: 'PLN',
      paid: true,
    });
    expect(res.body.visits[0]).not.toHaveProperty('note');
    expect(res.text).not.toContain('Lubi krótko po bokach');
    expect(res.body.loyalty[0].balance).toBeGreaterThan(0);
    expect(res.body.loyalty[0].history[0]).toMatchObject({ type: 'earn' });
    const log = await ctx.prisma.auditLog.findFirst({ where: { action: 'customer.exported' } });
    expect(log).toMatchObject({ entityId: customerId, actorUserId: owner.userId });
  });

  it('denies reception, specialists with client access and removed members', async () => {
    const where = { userId_organizationId: { userId: kasia.userId, organizationId: orgId } };
    const download = () => ctx.http().get(`${customersBase}/${customerId}/export`).set(kasia.auth);
    for (const staffAccess of ['reception', 'specialist_pro'] as const) {
      await ctx.prisma.membership.update({
        where,
        data: {
          staffAccess,
          permissionOverrides: {
            viewClientHistory: true,
            viewClientNotes: true,
            viewClientContacts: true,
          },
        },
      });
      await download().expect(403);
    }
    await ctx.prisma.membership.delete({ where });
    await download().expect(404);
  });

  it('only the owner: managers and staff get 403', async () => {
    for (const user of [manager, kasia]) {
      const res = await ctx.http().get(`${customersBase}/${customerId}/export`).set(user.auth);
      expect(res.status).toBe(403);
    }
  });
});

describe('client data erasure (GDPR)', () => {
  it('does not replay the original card when a lost create response is retried after erasure', async () => {
    const create = () =>
      ctx
        .http()
        .post(customersBase)
        .set(owner.auth)
        .set('Idempotency-Key', 'add-client-retry')
        .send({
          name: 'Ola Nowak',
          phone: '+48600000003',
          email: 'ola@example.com',
          note: 'Private note',
          tags: ['private-tag'],
          birthday: '03-12',
        });
    const { body: created } = await create().expect(201);
    expect(created.name).toBe('Ola Nowak');
    const erased = await ctx
      .http()
      .post(`${customersBase}/${created.id}/anonymize`)
      .set(owner.auth)
      .send({ version: created.version })
      .expect(200);
    const replay = await create().expect(201);
    expectShape('CustomerDetail', replay.body);
    expect(replay.body).toMatchObject({
      id: created.id,
      name: '—',
      phone: '',
      email: null,
      note: null,
      tags: [],
      birthday: null,
      anonymizedAt: erased.body.anonymizedAt,
    });
    const search = await ctx
      .http()
      .get(customersBase)
      .query({ search: 'ola@example.com' })
      .set(owner.auth)
      .expect(200);
    expect(search.body).toEqual([]);
    expect(await ctx.prisma.customer.count({ where: { organizationId: orgId } })).toBe(2);
  });

  it('removes the client from staff summaries without changing another visit or day totals', async () => {
    const day = dayAhead(-1);
    const visit = async (
      hour: number,
      drink: string,
      person: { customerId: string } | { customer: { name: string; phone: string } },
    ) => {
      const { body } = await ctx
        .http()
        .post(`${base}/appointments`)
        .set(owner.auth)
        .send({
          serviceId: haircutId,
          staffId,
          start: at(day, hour),
          alreadyHappened: true,
          ...person,
        })
        .expect(201);
      await ctx.prisma.appointment.update({
        where: { id: body.id },
        data: { wishMood: 'quiet', wishDrinkName: drink },
      });
      return body.id as string;
    };
    const first = await visit(10, 'Espresso', { customerId });
    const second = await visit(11, 'Tea', { customer: { name: 'Ola', phone: '+48600000003' } });
    const jobs = ctx.app.get(StaffAlertsJobs);
    await jobs.run(new Date(at(day, 8, 30)));
    await jobs.run(new Date(at(day, 22)));
    const feed = async (user: SignedInUser) =>
      (await ctx.http().get('/v1/me/notifications').set(user.auth).expect(200))
        .body as NotificationResponse[];
    const before = await feed(kasia);
    expect(
      before.find((n) => n.type === 'summary.morning')?.data.summary?.wishes[0]?.customerName,
    ).toBe('Jan Nowak');
    expect(before.find((n) => n.type === 'visits.unclosed')?.data.visits?.[0]?.customerName).toBe(
      'Jan Nowak',
    );

    await anonymize(1).expect(200);
    for (const user of [kasia, owner, manager]) {
      const after = await feed(user);
      expect.soft(after.find((n) => n.type === 'summary.morning')?.data.summary).toMatchObject({
        visits: 2,
        wishes: [{ customerName: 'Ola', drink: 'Tea' }],
      });
      expect.soft(after.find((n) => n.type === 'visits.unclosed')?.data.visits).toMatchObject([
        { appointmentId: first, customerName: '—' },
        { appointmentId: second, customerName: 'Ola' },
      ]);
      expect.soft(JSON.stringify(after)).not.toContain('Jan Nowak');
    }
  });

  it('serializes two erasures of the same card and records one erasure', async () => {
    const results = await Promise.all([anonymize(1), anonymize(1)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expectError(results.find((r) => r.status === 409)!.body, 'CUSTOMER_ANONYMIZED');
    expect(
      await ctx.prisma.auditLog.count({
        where: { action: 'customer.anonymized', entityId: customerId },
      }),
    ).toBe(1);
  });

  const waitingForLock = (table: string) =>
    ctx.prisma.$queryRaw<unknown[]>`
        SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
          AND wait_event_type = 'Lock' AND query LIKE ${'%' + table + '%'}`;

  it('finishes erasure during the first payment that opens a loyalty account', async () => {
    const visit = await pastVisit();
    let payment!: Promise<Response>;
    let erase!: Promise<Response>;
    await ctx.prisma.$transaction(
      async (tx) => {
        // Hold the payment after it has updated the visit, before the account references the card.
        await tx.$executeRaw`LOCK TABLE loyalty_account IN SHARE MODE`;
        payment = ctx
          .http()
          .post(`${base}/appointments/${visit.id}/payment`)
          .set(owner.auth)
          .send({ version: visit.version, paid: true })
          .then((r) => r);
        await expect
          .poll(() => waitingForLock('loyalty_account'), { timeout: 3000 })
          .toHaveLength(1);
        erase = anonymize(1).then((r) => r);
        await expect.poll(() => waitingForLock('appointment'), { timeout: 3000 }).toHaveLength(1);
      },
      { timeout: 10000 },
    );
    const results = await Promise.all([payment, erase]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const after = await ctx
      .http()
      .get(`${base}/appointments/${visit.id}`)
      .set(owner.auth)
      .expect(200);
    expect(after.body).toMatchObject({ paidAt: expect.any(String), priceGrosze: 8000, note: null });
    expect(after.text).not.toContain('Jan Nowak');
    for (const days of [0, 6]) {
      const calendar = await ctx
        .http()
        .get(`${base}/calendar`)
        .set(owner.auth)
        .query({ from: after.body.date, to: addDays(after.body.date, days) })
        .expect(200);
      expect(calendar.body.appointments).toMatchObject([
        { id: visit.id, customer: { name: '—', phone: '', email: null }, note: null },
      ]);
      expect(calendar.text).not.toContain('Lubi krótko po bokach');
    }
    expect(
      await ctx.prisma.loyaltyTransaction.count({
        where: { appointmentId: visit.id, type: 'earn' },
      }),
    ).toBe(1);
  });

  it('refuses erasure when a parallel booking is committing for this card', async () => {
    // Stop the booking after the appointment insert (FK holds a key-share lock on the card).
    // Only let it commit once erasure is also waiting for the card.
    let booking!: ReturnType<typeof futureVisit>;
    let erase!: Promise<Response>;
    await ctx.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`LOCK TABLE appointment_event IN SHARE MODE`;
        booking = futureVisit();
        await expect
          .poll(() => waitingForLock('appointment_event'), { timeout: 3000 })
          .toHaveLength(1);
        erase = anonymize(1).then((res) => res);
        await expect.poll(() => waitingForLock('customer'), { timeout: 3000 }).toHaveLength(1);
      },
      { timeout: 10000 },
    );
    const [visit, result] = await Promise.all([booking, erase]);
    expect(result.status).toBe(409);
    expectError(result.body, 'CUSTOMER_HAS_UPCOMING_VISITS');
    expect((await card().expect(200)).body).toMatchObject({
      name: 'Jan Nowak',
      version: 1,
      anonymizedAt: null,
      visits: [{ id: visit.id }],
    });
  });

  it('keeps adjustment reasons private and erases them from the audit and saved reply', async () => {
    const reason = 'Jan Nowak +48600000002';
    const adjust = () =>
      ctx
        .http()
        .post(`/v1/organizations/${orgId}/loyalty/accounts/${customerId}/adjustments`)
        .set(owner.auth)
        .set('Idempotency-Key', 'adjust-jan')
        .send({ points: 25, reason });
    const download = () => ctx.http().get(`${customersBase}/${customerId}/export`).set(owner.auth);
    expect((await adjust().expect(201)).text).toContain(reason);
    const file = await download().expect(200);
    expect(file.text).not.toContain(reason);
    expect(file.body.loyalty[0].history).toEqual([
      { type: 'adjust', points: 2500, at: expect.any(String) },
    ]);
    await anonymize(1).expect(200);

    const log = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { action: 'loyalty.balance.adjusted', entityId: customerId },
    });
    expect.soft(log.metadata).toEqual({ points: 25, currency: 'PLN' });
    const denied = await download().expect(409);
    expect(denied.body.error.code).toBe('CUSTOMER_ANONYMIZED');
    expect(denied.body).not.toHaveProperty('loyalty');
    const replay = await adjust().expect(201);
    expect.soft(replay.text).not.toContain('Jan Nowak');
    expectShape('LoyaltyAccount', replay.body);
    expect(replay.body).toMatchObject({
      customer: { name: '—' },
      balance: 25,
      transactions: [{ points: 25, customer: { name: '—' }, note: null }],
    });
    expect(await ctx.prisma.loyaltyTransaction.count()).toBe(1);

    // The salon's own views of the ledger, and no new reason about an erased client.
    const loyalty = `/v1/organizations/${orgId}/loyalty`;
    const account = await ctx
      .http()
      .get(`${loyalty}/accounts/${customerId}`)
      .set(owner.auth)
      .expect(200);
    expect(account.body.transactions).toMatchObject([{ points: 25, note: null }]);
    const all = await ctx.http().get(`${loyalty}/transactions`).set(owner.auth).expect(200);
    expect(all.body).toMatchObject([{ points: 25, note: null }]);
    const refused = await ctx
      .http()
      .post(`${loyalty}/accounts/${customerId}/adjustments`)
      .set(owner.auth)
      .send({ points: 5, reason })
      .expect(409);
    expectError(refused.body, 'CUSTOMER_ANONYMIZED');
    expect(await ctx.prisma.loyaltyTransaction.count()).toBe(1);
  });

  it('blanks the text searched for in earlier downloads of the client list', async () => {
    const other = await createOrgWithLocation(ctx, owner, 'Other');
    const row = (organizationId: string, metadata: object) =>
      ctx.prisma.auditLog.create({
        data: {
          organizationId,
          entityType: 'organization',
          entityId: organizationId,
          action: 'customers.exported',
          metadata,
        },
      });
    const old = await row(orgId, { count: 1, filters: { search: 'Jan Nowak', noShows: 'yes' } });
    const plain = await row(orgId, { count: 3 });
    const foreign = await row(other.orgId, { count: 1, filters: { search: 'Adam' } });
    await anonymize(1).expect(200);
    const metadata = async (id: string) =>
      (await ctx.prisma.auditLog.findUniqueOrThrow({ where: { id } })).metadata;
    expect(await metadata(old.id)).toEqual({ count: 1, filters: { search: true, noShows: 'yes' } });
    expect(await metadata(plain.id)).toEqual({ count: 3 });
    expect(await metadata(foreign.id)).toEqual({ count: 1, filters: { search: 'Adam' } });
  });

  it('redacts legacy cancellation reasons in the audit and mail queue, preserving status changes', async () => {
    const visit = await futureVisit();
    const reason = 'Jan Nowak dzwonił';
    await ctx
      .http()
      .post(`${base}/appointments/${visit.id}/cancel`)
      .set(owner.auth)
      .send({ version: visit.version, reason })
      .expect(200);
    const log = await ctx.prisma.auditLog.create({
      data: {
        organizationId: orgId,
        entityType: 'appointment',
        entityId: visit.id,
        action: 'appointment.cancelled',
        metadata: { from: 'completed', to: 'cancelled', reason },
      },
    });
    const mail = () =>
      ctx.prisma.notificationOutbox.findFirstOrThrow({ where: { type: 'client_cancelled' } });
    expect((await mail()).payload).toMatchObject({ reason });
    await anonymize(1).expect(200);
    expect((await mail()).payload).not.toHaveProperty('reason');
    expect(
      (await ctx.prisma.auditLog.findUniqueOrThrow({ where: { id: log.id } })).metadata,
    ).toEqual({ from: 'completed', to: 'cancelled' });
  });

  it('erases the guard release note, keeping the release', async () => {
    await ctx
      .http()
      .post(`${base}/cancellation-guard/clients/${customerId}/release`)
      .set(owner.auth)
      .send({ note: 'Jan Nowak dzwonił' })
      .expect(200);
    await anonymize(1).expect(200);
    expect(
      await ctx.prisma.cancellationGuardRelease.findFirstOrThrow({ where: { customerId } }),
    ).toMatchObject({ note: null, releasedByUserId: owner.userId });
  });

  it('redacts only the voucher payment tied to the visit, including saved replies', async () => {
    const appointmentId = await pastPaidVisit();
    const vouchers = `${base}/gift-vouchers`;
    const { body: voucher } = await ctx
      .http()
      .post(vouchers)
      .set(owner.auth)
      .send({ amountGrosze: 5000, recipient: 'Ola', note: 'Gift from Ola' })
      .expect(201);
    const pay = () =>
      ctx
        .http()
        .post(`${vouchers}/${voucher.id}/redeem`)
        .set(owner.auth)
        .set('Idempotency-Key', 'pay-jan-visit')
        .send({ appointmentId, amountGrosze: 1000, note: 'Jan Nowak' });
    expect((await pay().expect(200)).text).toContain('Jan Nowak');
    const till = () =>
      ctx
        .http()
        .post(`${vouchers}/${voucher.id}/redeem`)
        .set(owner.auth)
        .set('Idempotency-Key', 'pay-at-till')
        .send({ amountGrosze: 500, note: 'Ola' });
    await till().expect(200);
    await anonymize(1).expect(200);
    expect.soft((await pay().expect(200)).text).not.toContain('Jan Nowak');
    const replay = await till().expect(200);
    expect(replay.text).not.toContain('Jan Nowak');
    expect(replay.body).toMatchObject({
      voucher: { balanceGrosze: 3500 },
      uses: [{ note: 'Ola' }, { appointmentId, note: null }],
    });
    const saved = await ctx.prisma.giftVoucher.findUniqueOrThrow({
      where: { id: voucher.id },
      include: { uses: true },
    });
    expect(saved).toMatchObject({ balanceGrosze: 3500, recipient: 'Ola', note: 'Gift from Ola' });
    expect(saved.uses).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ appointmentId, note: null, amountGrosze: 1000 }),
        expect.objectContaining({ appointmentId: null, note: 'Ola' }),
      ]),
    );
  });

  it('rejects a foreign card and leaves the other salon and shared push device intact', async () => {
    const otherOwner = await signUp(ctx, 'second@example.com');
    const other = await createOrgWithLocation(ctx, otherOwner, 'Other');
    const foreign = await ctx.prisma.customer.create({
      data: {
        organizationId: other.orgId,
        name: 'Jan at Other',
        phone: '+48600000002',
        email: 'jan@example.com',
      },
    });
    const person = await ctx.prisma.person.create({ data: { email: 'jan@example.com' } });
    const session = await ctx.prisma.clientSession.create({
      data: {
        personId: person.id,
        clientType: 'mobile',
        tokenHash: 's'.repeat(64),
        expiresAt: new Date(Date.now() + DAY),
      },
    });
    const device = await ctx.prisma.clientPushDevice.create({
      data: {
        personId: person.id,
        sessionId: session.id,
        token: 'test-device',
        platform: 'ios',
      },
    });
    await ctx.http().get(`${customersBase}/${foreign.id}/export`).set(owner.auth).expect(404);
    await ctx
      .http()
      .post(`${customersBase}/${foreign.id}/anonymize`)
      .set(owner.auth)
      .send({ version: 1 })
      .expect(404);
    const download = await ctx
      .http()
      .get(`${customersBase}/${customerId}/export`)
      .set(owner.auth)
      .expect(200);
    expect(download.text).not.toContain(foreign.name);
    expect(download.text).not.toContain(device.token);
    await anonymize(1).expect(200);
    expect(await ctx.prisma.customer.findUnique({ where: { id: foreign.id } })).toEqual(foreign);
    expect(await ctx.prisma.clientPushDevice.findUnique({ where: { id: device.id } })).toEqual(
      device,
    );
  });

  it('waits until upcoming visits are cancelled', async () => {
    const visit = await futureVisit();
    const refused = await anonymize(1).expect(409);
    expectError(refused.body, 'CUSTOMER_HAS_UPCOMING_VISITS');
    await ctx
      .http()
      .post(`${base}/appointments/${visit.id}/cancel`)
      .set(owner.auth)
      .send({ version: visit.version, reason: 'Jan prosi o usunięcie danych' })
      .expect(200);
    const before = (await card().expect(200)).body;
    await anonymize(before.version).expect(200);
  });

  it('erases the personal data and keeps the visits for statistics', async () => {
    const pastId = await pastPaidVisit();
    const future = await futureVisit();
    await ctx
      .http()
      .post(`${base}/appointments/${future.id}/cancel`)
      .set(owner.auth)
      .send({ version: future.version, reason: 'Jan Nowak dzwonił: wyjazd' })
      .expect(200);
    await ctx.prisma.appointmentAccessToken.create({
      data: {
        appointmentId: pastId,
        tokenHash: 'h'.repeat(64),
        expiresAt: new Date(Date.now() + DAY),
      },
    });
    const before = (await card().expect(200)).body;
    expect(before.anonymizedAt).toBeNull();
    const staffNotifications = () =>
      ctx.prisma.notification.findMany({
        where: { appointmentId: { in: [pastId, future.id] } },
      });
    expect(JSON.stringify(await staffNotifications())).toContain('Jan Nowak');

    const res = await anonymize(before.version).expect(200);
    expectShape('AnonymizedCustomer', res.body);
    expect(res.body).toMatchObject({ id: customerId, visitsKept: 2 });

    const after = (await card().expect(200)).body;
    expectShape('CustomerDetail', after);
    expect(after).toMatchObject({
      name: '—',
      phone: '',
      email: null,
      note: null,
      tags: [],
      anonymizedAt: res.body.anonymizedAt,
    });
    expect(after.visits).toHaveLength(2);

    // Visits and prices stay, without the free text.
    const visits = await ctx.prisma.appointment.findMany({ where: { customerId } });
    expect(visits.map((v) => [v.priceGrosze, v.note, v.cancelReason, v.holdContact])).toEqual([
      [8000, null, null, null],
      [8000, null, null, null],
    ]);
    const events = await ctx.prisma.appointmentEvent.findMany({
      where: { appointmentId: future.id },
    });
    expect(JSON.stringify(events)).not.toContain('wyjazd');
    expect(events.some((e) => e.type === 'cancelled')).toBe(true);
    expect(JSON.stringify(await staffNotifications())).not.toContain('Jan Nowak');
    expect(
      await ctx.prisma.appointmentAccessToken.count({ where: { appointmentId: pastId } }),
    ).toBe(0);
    // Loyalty entries stay (the ledger is append-only).
    expect(await ctx.prisma.loyaltyTransaction.count()).toBeGreaterThan(0);

    // Not listed any more, cannot be filled in again or erased twice.
    const list = await ctx.http().get(customersBase).set(owner.auth).expect(200);
    expect(list.body.map((c: { id: string }) => c.id)).not.toContain(customerId);
    const patch = await ctx
      .http()
      .patch(`${customersBase}/${customerId}`)
      .set(owner.auth)
      .send({ version: after.version, name: 'Jan Nowak' })
      .expect(409);
    expectError(patch.body, 'CUSTOMER_ANONYMIZED');
    expectError((await anonymize(after.version).expect(409)).body, 'CUSTOMER_ANONYMIZED');

    const log = await ctx.prisma.auditLog.findFirst({ where: { action: 'customer.anonymized' } });
    expect(log).toMatchObject({ entityId: customerId, actorUserId: owner.userId });
    expect(JSON.stringify(log)).not.toContain('Jan');
  });

  it('task 616: the wishes and the waiting-list entries go too', async () => {
    const pastId = await pastPaidVisit();
    await ctx.prisma.customer.update({
      where: { id: customerId },
      data: { wishMood: 'quiet', wishDrink: 'coffee', wishNote: 'Wrażliwa skóra głowy' },
    });
    await ctx.prisma.appointment.update({
      where: { id: pastId },
      data: { wishMood: 'quiet', wishNote: 'Alergia na amoniak' },
    });
    const locationId = (await ctx.prisma.location.findFirstOrThrow()).id;
    const entry = (data: Partial<Parameters<typeof ctx.prisma.waitlistEntry.create>[0]['data']>) =>
      ctx.prisma.waitlistEntry.create({
        data: {
          locationId,
          serviceId: haircutId,
          date: new Date('2030-01-10'),
          name: 'Jan Nowak',
          email: 'Jan@example.com',
          phone: '+48600000002',
          tokenHash: Math.random().toString(16).slice(2).padEnd(64, 'a'),
          ...data,
        } as Parameters<typeof ctx.prisma.waitlistEntry.create>[0]['data'],
      });
    const waiting = await entry({});
    const hold = await ctx.prisma.appointment.create({
      data: {
        locationId,
        serviceId: haircutId,
        staffId,
        startAt: new Date(Date.now() + 2 * DAY),
        endAt: new Date(Date.now() + 2 * DAY + 30 * 60_000),
        blockedUntil: new Date(Date.now() + 2 * DAY + 30 * 60_000),
        status: 'held',
        holdExpiresAt: new Date(Date.now() + 15 * 60_000),
        holdTokenHash: 'w'.repeat(64),
        holdContact: { name: 'Jan Nowak', email: 'jan@example.com', phone: '+48600000002' },
        priceGrosze: 8000,
        durationMinutes: 30,
        bufferMinutes: 0,
        source: 'online',
      },
    });
    const offered = await entry({
      status: 'offered',
      offerAppointmentId: hold.id,
      offerExpiresAt: new Date(Date.now() + 15 * 60_000),
      offerTokenHash: 'o'.repeat(64),
    });
    const done = await entry({ status: 'booked' });
    // Someone else on the list stays untouched.
    const other = await entry({ name: 'Ola', email: 'ola@example.com', phone: null });

    const before = (await card().expect(200)).body;
    await anonymize(before.version).expect(200);

    const customer = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect([customer.wishMood, customer.wishDrink, customer.wishNote]).toEqual([null, null, null]);
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: pastId } });
    expect([visit.wishMood, visit.wishNote]).toEqual([null, null]);
    const entries = await ctx.prisma.waitlistEntry.findMany({ orderBy: { createdAt: 'asc' } });
    const byId = new Map(entries.map((e) => [e.id, e]));
    for (const id of [waiting.id, offered.id, done.id]) {
      expect(byId.get(id)).toMatchObject({ name: '—', email: 'anonymized@invalid', phone: null });
    }
    expect(byId.get(waiting.id)?.status).toBe('cancelled');
    expect(byId.get(offered.id)?.status).toBe('cancelled');
    expect(byId.get(done.id)?.status).toBe('booked');
    expect(byId.get(other.id)).toMatchObject({ name: 'Ola', email: 'ola@example.com' });
    // The time held for the offer is free again.
    const released = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: hold.id } });
    expect(released.status).toBe('expired');
    expect(released.holdContact).toBeNull();
    expect(JSON.stringify(entries)).not.toContain('Jan');
  });

  it('clears expired hold contacts and unused codes only for this address in this salon', async () => {
    const expired = async (email: string, start: number) => {
      const endAt = new Date(start + 30 * 60_000);
      return ctx.prisma.appointment.create({
        data: {
          locationId,
          staffId,
          serviceId: haircutId,
          source: 'online',
          status: 'expired',
          startAt: new Date(start),
          endAt,
          blockedUntil: endAt,
          durationMinutes: 30,
          bufferMinutes: 0,
          priceGrosze: 8000,
          holdContact: { email, phone: '+48600000002' },
          verificationCode: {
            create: { email, codeHash: 'h'.repeat(64), expiresAt: new Date(Date.now() - DAY) },
          },
        },
      });
    };
    await ctx.prisma.customer.update({
      where: { id: customerId },
      data: { email: 'jan_e@example.com' },
    });
    const mine = await expired('JAN_E@example.com', Date.now() + DAY);
    const other = await expired('janxe@example.com', Date.now() + 2 * DAY);
    await anonymize(1).expect(200);
    const hold = (id: string) =>
      ctx.prisma.appointment.findUniqueOrThrow({
        where: { id },
        include: { verificationCode: true },
      });
    expect(await hold(mine.id)).toMatchObject({ holdContact: null, verificationCode: null });
    expect(await hold(other.id)).toMatchObject({
      holdContact: other.holdContact,
      verificationCode: { email: 'janxe@example.com' },
    });
  });

  it('checks the version and the role', async () => {
    expectError((await anonymize(99).expect(409)).body, 'VERSION_CONFLICT');
    for (const user of [manager, kasia]) {
      expect((await anonymize(1, user.auth)).status).toBe(403);
    }
    const unchanged = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect(unchanged).toMatchObject({ name: 'Jan Nowak', anonymizedAt: null });
  });
});
