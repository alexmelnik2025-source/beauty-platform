import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { REFRESH_FAILED_PER_IP, REFRESH_PER_SESSION } from '../src/auth/auth.controller';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  PASSWORD,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Owner's answers of 08.12.2026:
 * - D-02: a specialist takes the payment of their own visit (also with a gift voucher); someone
 *   else's visit still needs "manageAllAppointments".
 * - AU-B7: renewing the session is limited per session, not only per IP, so several salon devices
 *   on one Wi-Fi are not signed out.
 */

const TZ = 'Europe/Warsaw';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

describe('D-02: a specialist takes the payment of their own visit', () => {
  let owner: SignedInUser;
  let kasia: SignedInUser;
  let base: string;
  let orgId: string;
  let serviceId: string;
  let kasiaStaffId: string;
  let olaStaffId: string;
  let kasiaMembershipId: string;

  beforeEach(async () => {
    await resetState(ctx);
    hour = 8;
    owner = await signUp(ctx, 'owner@example.com');
    let locationId: string;
    ({ orgId, locationId } = await createOrgWithLocation(ctx, owner, 'Barber'));
    base = `/v1/organizations/${orgId}/locations/${locationId}`;
    serviceId = (
      await ctx
        .http()
        .post(`${base}/services`)
        .set(owner.auth)
        .send({ name: 'Strzyżenie', durationMinutes: 45, priceGrosze: 8000 })
        .expect(201)
    ).body.id;
    const ids: string[] = [];
    for (const name of ['Kasia', 'Ola']) {
      const staff = await ctx
        .http()
        .post(`${base}/staff`)
        .set(owner.auth)
        .send({ displayName: name, serviceIds: [serviceId] })
        .expect(201);
      await ctx
        .http()
        .put(`${base}/staff/${staff.body.id}/working-hours`)
        .set(owner.auth)
        .send({
          days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
            weekday,
            intervals: [{ start: '08:00', end: '20:00' }],
          })),
        })
        .expect(200);
      ids.push(staff.body.id);
    }
    [kasiaStaffId, olaStaffId] = ids as [string, string];
    kasia = await signUp(ctx, 'kasia@example.com');
    kasiaMembershipId = (
      await ctx.prisma.membership.create({
        data: {
          userId: kasia.userId,
          organizationId: orgId,
          role: 'staff',
          locations: { create: [{ locationId }] },
        },
      })
    ).id;
    await ctx.prisma.staffMember.update({
      where: { id: kasiaStaffId },
      data: { userId: kasia.userId },
    });
  });

  /** A visit of yesterday entered by the owner, then marked as "came" (or left booked). */
  let hour = 8;
  async function pastVisit(staffId: string, status: 'completed' | 'confirmed' = 'completed') {
    hour += 1;
    const day = addDays(localToday(Date.now(), TZ), 2);
    const created = await ctx
      .http()
      .post(`${base}/appointments`)
      .set(owner.auth)
      .send({
        serviceId,
        staffId,
        start: new Date(zonedToInstant(day, hour * 60, TZ)).toISOString(),
        customer: { name: 'Jan Nowak', phone: '+48600000002' },
      })
      .expect(201);
    const start = zonedToInstant(addDays(localToday(Date.now(), TZ), -1), hour * 60, TZ);
    await ctx.prisma.appointment.update({
      where: { id: created.body.id },
      data: {
        startAt: new Date(start),
        endAt: new Date(start + 45 * 60_000),
        blockedUntil: new Date(start + 45 * 60_000),
        status,
      },
    });
    return created.body.id as string;
  }

  const card = (id: string, auth = kasia.auth) =>
    ctx.http().get(`${base}/appointments/${id}`).set(auth);

  async function newVoucher(amountGrosze = 10000) {
    return (
      await ctx
        .http()
        .post(`${base}/gift-vouchers`)
        .set(owner.auth)
        .send({ amountGrosze })
        .expect(201)
    ).body as { id: string; code: string };
  }

  const redeem = (voucherId: string, body: object, auth = kasia.auth) =>
    ctx.http().post(`${base}/gift-vouchers/${voucherId}/redeem`).set(auth).send(body);

  it('sees the price of their own visit that took place and marks it paid', async () => {
    const came = await pastVisit(kasiaStaffId);
    const booked = await pastVisit(kasiaStaffId, 'confirmed');
    // A specialist without "own results" sees the price to take the payment of a visit that
    // took place; a booked visit still has no price for them (as before).
    const visit = (await card(came).expect(200)).body;
    expect(visit).toMatchObject({ priceGrosze: 8000, discountGrosze: 0 });
    expect((await card(booked).expect(200)).body.priceGrosze).toBeNull();
    const list = await ctx
      .http()
      .get(`${base}/appointments`)
      .query({
        from: addDays(localToday(Date.now(), TZ), -1),
        to: addDays(localToday(Date.now(), TZ), -1),
      })
      .set(kasia.auth)
      .expect(200);
    expect(
      list.body.map((a: { id: string; priceGrosze: number | null }) => [a.id, a.priceGrosze]),
    ).toEqual(
      expect.arrayContaining([
        [came, 8000],
        [booked, null],
      ]),
    );

    const paid = await ctx
      .http()
      .post(`${base}/appointments/${came}/payment`)
      .set(kasia.auth)
      .send({ version: visit.version, paid: true, method: 'cash' })
      .expect(200);
    expect(paid.body).toMatchObject({ paymentMethod: 'cash' });
    expect(paid.body.paidAt).not.toBeNull();
    // A second click with the old version changes nothing.
    await ctx
      .http()
      .post(`${base}/appointments/${came}/payment`)
      .set(kasia.auth)
      .send({ version: visit.version, paid: false })
      .expect(409);
  });

  it('cannot take the payment of someone else’s visit without "manageAllAppointments"', async () => {
    const olas = await pastVisit(olaStaffId);
    // Seeing every calendar is not enough to take the payment there.
    await ctx.prisma.membership.update({
      where: { id: kasiaMembershipId },
      data: { permissionOverrides: { viewAllAppointments: true } },
    });
    const visit = (await card(olas).expect(200)).body;
    expect(visit.priceGrosze).toBeNull();
    await ctx
      .http()
      .post(`${base}/appointments/${olas}/payment`)
      .set(kasia.auth)
      .send({ version: visit.version, paid: true })
      .expect(403);
    const voucher = await newVoucher();
    await redeem(voucher.id, { amountGrosze: 3000, appointmentId: olas }).expect(403);
    const untouched = await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id: voucher.id } });
    expect(untouched.balanceGrosze).toBe(10000);
    expect(await ctx.prisma.giftVoucherUse.count()).toBe(0);

    // With "manageAllAppointments" (e.g. given by the owner) it is allowed.
    await ctx.prisma.membership.update({
      where: { id: kasiaMembershipId },
      data: { permissionOverrides: { viewAllAppointments: true, manageAllAppointments: true } },
    });
    expect((await card(olas).expect(200)).body.priceGrosze).toBe(8000);
    await redeem(voucher.id, { amountGrosze: 3000, appointmentId: olas }).expect(200);
  });

  it('pays their own visit with a gift voucher; the voucher’s checks still apply', async () => {
    const came = await pastVisit(kasiaStaffId);
    const voucher = await newVoucher(5000);
    const found = await ctx
      .http()
      .get(`${base}/gift-vouchers/code/${voucher.code}`)
      .set(kasia.auth)
      .expect(200);
    expect(found.body.voucher.balanceGrosze).toBe(5000);
    const used = await redeem(voucher.id, { amountGrosze: 3000, appointmentId: came }).expect(200);
    expect(used.body.voucher.balanceGrosze).toBe(2000);
    // More than is left → 409, nothing taken.
    const over = await redeem(voucher.id, { amountGrosze: 3000, appointmentId: came }).expect(409);
    expect(over.body.error.code).toBe('VOUCHER_BALANCE');
    // Two payments at the same moment: only what is left can be taken.
    const both = await Promise.all([
      redeem(voucher.id, { amountGrosze: 2000, appointmentId: came }),
      redeem(voucher.id, { amountGrosze: 2000, appointmentId: came }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const after = await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id: voucher.id } });
    expect(after.balanceGrosze).toBe(0);
    const payments = await ctx
      .http()
      .get(`${base}/appointments/${came}/gift-voucher-payments`)
      .set(kasia.auth)
      .expect(200);
    expect(payments.body.totalGrosze).toBe(5000);
    // A cancelled visit cannot be paid.
    const cancelled = await pastVisit(kasiaStaffId);
    await ctx.prisma.appointment.update({
      where: { id: cancelled },
      data: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: 'salon' },
    });
    const other = await newVoucher(5000);
    expect(
      (await redeem(other.id, { amountGrosze: 1000, appointmentId: cancelled }).expect(409)).body
        .error.code,
    ).toBe('VISIT_NOT_PAYABLE');
  });
});

describe('AU-B7: renewing the session on one salon Wi-Fi', () => {
  beforeEach(async () => {
    await resetState(ctx);
  });

  async function device(email: string): Promise<{ refreshToken: string }> {
    const res = await ctx
      .http()
      .post('/v1/auth/login')
      .send({ email, password: PASSWORD, clientType: 'mobile' })
      .expect(200);
    return res.body;
  }

  /** Renews the device's session `times` times; every answer must be 200. */
  async function renew(d: { refreshToken: string }, times: number): Promise<void> {
    for (let i = 0; i < times; i++) {
      const res = await ctx
        .http()
        .post('/v1/auth/refresh')
        .send({ refreshToken: d.refreshToken })
        .expect(200);
      d.refreshToken = res.body.refreshToken;
    }
  }

  it('several devices behind one IP are not signed out; one session is still limited', async () => {
    await signUp(ctx, 'owner@example.com');
    await signUp(ctx, 'kasia@example.com');
    const devices = [
      await device('owner@example.com'),
      await device('kasia@example.com'),
      await device('owner@example.com'),
    ];
    // 3 × 100 = 300 renewals from one IP in a few seconds (the old limit was 120 per IP).
    for (const d of devices) await renew(d, 100);
    // One session renewing all the time is still stopped after 120 renewals in 15 minutes.
    await renew(devices[0]!, REFRESH_PER_SESSION - 100);
    const limited = await ctx
      .http()
      .post('/v1/auth/refresh')
      .send({ refreshToken: devices[0]!.refreshToken })
      .expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    // The other devices go on.
    await renew(devices[1]!, 1);
  });

  it('guessing refresh tokens is still stopped per IP', async () => {
    await signUp(ctx, 'owner@example.com');
    const d = await device('owner@example.com');
    for (let i = 0; i < REFRESH_FAILED_PER_IP; i++) {
      await ctx
        .http()
        .post('/v1/auth/refresh')
        .send({ refreshToken: `guess-${i}-${'x'.repeat(40)}` })
        .expect(401);
    }
    // From now on this IP is refused, even with a good token, until the window ends.
    await ctx
      .http()
      .post('/v1/auth/refresh')
      .send({ refreshToken: `guess-last-${'x'.repeat(40)}` })
      .expect(429);
    await ctx.http().post('/v1/auth/refresh').send({ refreshToken: d.refreshToken }).expect(429);
  });
});
