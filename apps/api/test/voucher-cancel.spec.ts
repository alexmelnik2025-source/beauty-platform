import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppointmentWriter, versionConflict } from '../src/booking/appointment-writer';
import { AutoCompleteService } from '../src/booking/auto-complete.service';
import {
  at,
  bookInSalon,
  bookOnline,
  CLIENT,
  dayAhead,
  lastCode,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';
import { createTestApp, expectError, resetState, type TestContext } from './helpers';

let ctx: TestContext;
let salon: Salon;
let vouchers: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  vouchers = `${salon.base}/gift-vouchers`;
});

async function sell(): Promise<string> {
  const sold = await ctx
    .http()
    .post(vouchers)
    .set(salon.owner.auth)
    .send({ amountGrosze: 5000 })
    .expect(201);
  return sold.body.id;
}

async function redeem(
  id: string,
  appointmentId: string | null,
  amountGrosze = 1000,
): Promise<string> {
  const paid = await ctx
    .http()
    .post(`${vouchers}/${id}/redeem`)
    .set(salon.owner.auth)
    .send({ amountGrosze, appointmentId: appointmentId ?? undefined })
    .expect(200);
  return paid.body.uses[0].id;
}

const undo = (id: string, useId: string) =>
  ctx.http().post(`${vouchers}/${id}/uses/${useId}/undo`).set(salon.manager.auth);

const cancel = (id: string, version: number) =>
  ctx
    .http()
    .post(`${salon.base}/appointments/${id}/cancel`)
    .set(salon.owner.auth)
    .send({ version, reason: 'Closed' });

const cancelByLink = (token: string) =>
  ctx.http().post(`/v1/public/appointments/${token}/cancel`).send({});

const voucher = (id: string) =>
  ctx.prisma.giftVoucher.findUniqueOrThrow({
    where: { id },
    include: { uses: { orderBy: { id: 'asc' } } },
  });

const history = (appointmentId: string) =>
  ctx.prisma.appointmentEvent.findMany({
    where: { appointmentId, type: 'cancelled' },
  });

describe('voucher payments on visit cancellation (G002)', () => {
  it('refunds each card once, leaving till payments and a different visit alone', async () => {
    const visit = await bookInSalon(ctx, salon, at(dayAhead(3), 10));
    const other = await bookInSalon(ctx, salon, at(dayAhead(3), 11));
    const first = await sell();
    const second = await sell();
    await redeem(first, visit.id, 1200);
    await redeem(first, other.id, 500);
    await redeem(first, visit.id, 300);
    await redeem(second, null, 800);
    await redeem(second, visit.id, 4200);

    await cancel(visit.id, visit.version).expect(200);
    expectError((await cancel(visit.id, visit.version).expect(409)).body, 'VERSION_CONFLICT');
    const undone = {
      appointmentId: visit.id,
      undoneAt: expect.any(Date),
      undoneByUserId: salon.owner.userId,
    };
    expect(await voucher(first)).toMatchObject({
      balanceGrosze: 4500,
      uses: [undone, { appointmentId: other.id, undoneAt: null }, undone],
    });
    expect(await voucher(second)).toMatchObject({
      balanceGrosze: 4200,
      uses: [{ appointmentId: null, undoneAt: null }, undone],
    });
    expect(await history(visit.id)).toMatchObject([
      {
        actor: 'staff',
        actorUserId: salon.owner.userId,
        data: { reason: 'Closed', voucherRefundGrosze: 5700 },
      },
    ]);
  });

  it('restores a fully spent, expired voucher by link without extending it or refunding twice', async () => {
    const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(dayAhead(3), 10));
    const id = await sell();
    await redeem(id, appointmentId, 5000);
    const validUntil = new Date(dayAhead(-1));
    await ctx.prisma.giftVoucher.update({ where: { id }, data: { validUntil } });

    await cancelByLink(manageToken).expect(200);
    expectError((await cancelByLink(manageToken).expect(409)).body, 'TOO_LATE_TO_CHANGE');
    expect(await voucher(id)).toMatchObject({
      balanceGrosze: 5000,
      validUntil,
      uses: [{ undoneAt: expect.any(Date), undoneByUserId: null }],
    });
    expect(await history(appointmentId)).toMatchObject([
      { actor: 'customer', actorUserId: null, data: { voucherRefundGrosze: 5000 } },
    ]);
  });

  it('preserves earlier manual undos and ignores later ones when the client cancels in the app', async () => {
    const { appointmentId } = await bookOnline(ctx, salon, at(dayAhead(3), 10));
    const id = await sell();
    const before = await redeem(id, appointmentId, 700);
    const after = await redeem(id, appointmentId, 1300);
    await undo(id, before).expect(200);
    const email = CLIENT.email;
    await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
    const auth = await ctx
      .http()
      .post('/v1/client/auth/verify')
      .send({ email, code: lastCode(ctx, email), clientType: 'mobile' })
      .expect(200);
    await ctx
      .http()
      .post(`/v1/client/appointments/${appointmentId}/cancel`)
      .set('Authorization', `Bearer ${auth.body.token}`)
      .send({})
      .expect(200);
    await undo(id, after).expect(200);

    expect(await voucher(id)).toMatchObject({
      balanceGrosze: 5000,
      uses: [
        { id: before, undoneByUserId: salon.manager.userId, undoneAt: expect.any(Date) },
        { id: after, undoneByUserId: null, undoneAt: expect.any(Date) },
      ],
    });
    expect(await history(appointmentId)).toMatchObject([{ data: { voucherRefundGrosze: 1300 } }]);
  });

  it('refunds once when the salon and the client cancel concurrently', async () => {
    const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(dayAhead(3), 10));
    const { version } = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: appointmentId },
    });
    const id = await sell();
    await redeem(id, appointmentId);
    const results = await Promise.all([cancel(appointmentId, version), cancelByLink(manageToken)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await voucher(id)).toMatchObject({
      balanceGrosze: 5000,
      uses: [{ undoneAt: expect.any(Date) }],
    });
    expect(await history(appointmentId)).toMatchObject([{ data: { voucherRefundGrosze: 1000 } }]);
  });

  it('credits once when manual undo races with cancellation', async () => {
    const visit = await bookInSalon(ctx, salon, at(dayAhead(3), 10));
    const id = await sell();
    const useId = await redeem(id, visit.id);
    await Promise.all([cancel(visit.id, visit.version).expect(200), undo(id, useId).expect(200)]);
    expect(await voucher(id)).toMatchObject({
      balanceGrosze: 5000,
      uses: [{ undoneAt: expect.any(Date) }],
    });
  });

  it('rolls back both the cancellation and the refund if history cannot be saved', async () => {
    const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(dayAhead(3), 10));
    const id = await sell();
    await redeem(id, appointmentId);
    const event = vi
      .spyOn(ctx.app.get(AppointmentWriter), 'event')
      .mockRejectedValueOnce(versionConflict());
    try {
      expectError((await cancelByLink(manageToken).expect(409)).body, 'VERSION_CONFLICT');
    } finally {
      event.mockRestore();
    }
    expect(await history(appointmentId)).toHaveLength(0);
    expect(await voucher(id)).toMatchObject({ balanceGrosze: 4000, uses: [{ undoneAt: null }] });
    await cancelByLink(manageToken).expect(200);
    expect((await voucher(id)).balanceGrosze).toBe(5000);
  });

  it('a voided voucher does not block cancellation or a refund to another card', async () => {
    const visit = await bookInSalon(ctx, salon, at(dayAhead(3), 10));
    const voided = await sell();
    const active = await sell();
    await redeem(voided, visit.id, 600);
    await redeem(active, visit.id);
    await ctx.http().post(`${vouchers}/${voided}/cancel`).set(salon.owner.auth).expect(200);
    await cancel(visit.id, visit.version).expect(200);
    expect(await voucher(voided)).toMatchObject({
      cancelledAt: expect.any(Date),
      balanceGrosze: 4400,
      uses: [{ undoneAt: null }],
    });
    expect((await voucher(active)).balanceGrosze).toBe(5000);
    expect(await history(visit.id)).toMatchObject([{ data: { voucherRefundGrosze: 1000 } }]);
  });

  it('refunds when the owner cancels an automatically completed unpaid visit', async () => {
    const visit = await bookInSalon(ctx, salon, at(dayAhead(3), 10));
    const id = await sell();
    await redeem(id, visit.id);
    expect(await ctx.app.get(AutoCompleteService).run(new Date(at(dayAhead(3), 12)))).toBe(1);
    await cancel(visit.id, visit.version + 1).expect(200);
    expect(await voucher(id)).toMatchObject({
      balanceGrosze: 5000,
      uses: [{ undoneAt: expect.any(Date) }],
    });
  });

  it('keeps the original payment on a reschedule and on a no-show', async () => {
    const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(dayAhead(3), 10));
    const past = await bookInSalon(ctx, salon, at(dayAhead(2), 10));
    const id = await sell();
    await redeem(id, appointmentId);
    await redeem(id, past.id);
    const yesterday = dayAhead(-1);
    const endAt = new Date(at(yesterday, 10, 30));
    await ctx.prisma.appointment.update({
      where: { id: past.id },
      data: { startAt: new Date(at(yesterday, 10)), endAt, blockedUntil: endAt },
    });
    await ctx
      .http()
      .post(`/v1/public/appointments/${manageToken}/reschedule`)
      .send({ start: at(dayAhead(3), 12) })
      .expect(200);
    await ctx
      .http()
      .post(`${salon.base}/appointments/${past.id}/status`)
      .set(salon.owner.auth)
      .send({ version: past.version, status: 'no_show' })
      .expect(200);
    expect(await voucher(id)).toMatchObject({
      balanceGrosze: 3000,
      uses: [
        { appointmentId, undoneAt: null },
        { appointmentId: past.id, undoneAt: null },
      ],
    });
  });
});

describe('a cancelled gift voucher and the money', () => {
  const sellFor = async (paymentMethod: string) =>
    (
      await ctx
        .http()
        .post(vouchers)
        .set(salon.owner.auth)
        .send({ amountGrosze: 5000, paymentMethod })
        .expect(201)
    ).body.id as string;
  const cancelVoucher = (id: string) =>
    ctx.http().post(`${vouchers}/${id}/cancel`).set(salon.owner.auth).expect(200);
  const till = async (date: string) =>
    (
      await ctx
        .http()
        .get(`${salon.base}/reports/till-close`)
        .query({ date })
        .set(salon.owner.auth)
        .expect(200)
    ).body;

  it('takes only what was left on it from the till', async () => {
    const today = dayAhead(0);
    for (const method of ['cash', 'card']) {
      const id = await sellFor(method);
      await redeem(id, null, 2000);
      await cancelVoucher(id);
      await cancelVoucher(id);
    }
    // The sale stays as it was; what was left goes out of the till as a payout of this day.
    expect(await till(today)).toMatchObject({
      vouchersCashGrosze: 5000,
      movements: [{ kind: 'out', amountGrosze: 3000 }],
      expectedCashGrosze: 2000,
      otherPayments: [{ method: 'card', vouchers: 1, vouchersGrosze: 2000, totalGrosze: 2000 }],
    });
  });

  it('cancelled later, it leaves the day of the sale as it was', async () => {
    const id = await sellFor('cash');
    await redeem(id, null, 2000);
    const sold = new Date(at(dayAhead(-3), 12));
    await ctx.prisma.giftVoucher.update({ where: { id }, data: { createdAt: sold } });
    await cancelVoucher(id);
    expect(await till(dayAhead(-3))).toMatchObject({
      vouchersCashGrosze: 5000,
      movements: [],
      expectedCashGrosze: 5000,
    });
    expect(await till(dayAhead(0))).toMatchObject({
      vouchersCashGrosze: 0,
      movements: [{ kind: 'out', amountGrosze: 3000 }],
      expectedCashGrosze: -3000,
    });
  });

  it('a paid visit cannot give money back to a cancelled voucher', async () => {
    const visit = await bookInSalon(ctx, salon, at(dayAhead(3), 10));
    await ctx.prisma.appointment.update({
      where: { id: visit.id },
      data: { startAt: new Date(Date.now() - 7_200_000), endAt: new Date(Date.now() - 3_600_000) },
    });
    const post = (action: string, body: object) =>
      ctx
        .http()
        .post(`${salon.base}/appointments/${visit.id}/${action}`)
        .set(salon.owner.auth)
        .send(body);
    const came = (await post('status', { version: visit.version, status: 'completed' }).expect(200))
      .body;
    const id = (
      await ctx
        .http()
        .post(vouchers)
        .set(salon.owner.auth)
        .send({ amountGrosze: came.priceGrosze + 1000 })
        .expect(201)
    ).body.id as string;
    const { code } = await voucher(id);
    const paid = (
      await post('payment', {
        version: came.version,
        paid: true,
        checkout: {
          method: 'voucher',
          voucherCode: code,
          tipGrosze: 0,
          totalGrosze: came.priceGrosze,
        },
      }).expect(200)
    ).body;
    await cancelVoucher(id);
    expectError(
      (await post('payment', { version: paid.version, paid: false }).expect(409)).body,
      'VOUCHER_CANCELLED',
    );
    expect(await voucher(id)).toMatchObject({ balanceGrosze: 1000, uses: [{ undoneAt: null }] });
    expect(
      (await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: visit.id } })).paidAt,
    ).not.toBeNull();
  });
});
