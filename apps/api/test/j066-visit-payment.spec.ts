import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AppointmentWriter } from '../src/booking/appointment-writer';
import { AutoCompleteService } from '../src/booking/auto-complete.service';
import {
  at,
  bookInSalon,
  bookOnline,
  dayAhead,
  setUpSalon,
  type Salon,
} from './audit-notif-helpers';
import { createTestApp, expectError, resetState, type TestContext } from './helpers';

/** J066: payment, tip and automatic completion, repeated, simultaneous and interrupted. */

let ctx: TestContext;
let salon: Salon;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
});

const visitRow = (id: string) => ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });

/** Moves the visit to yesterday, 10:00–10:30. */
async function past(id: string) {
  const endAt = new Date(at(dayAhead(-1), 10, 30));
  await ctx.prisma.appointment.update({
    where: { id },
    data: {
      startAt: new Date(at(dayAhead(-1), 10)),
      endAt,
      blockedUntil: endAt,
      createdAt: new Date(at(dayAhead(-2), 10)),
    },
  });
}

async function cameYesterday() {
  const { id } = await bookInSalon(ctx, salon, at(dayAhead(3), 10));
  await past(id);
  await ctx.prisma.appointment.update({ where: { id }, data: { status: 'completed' } });
  return visitRow(id);
}

const url = (id: string, path: string) => `${salon.base}/appointments/${id}/${path}`;

const post = (id: string, path: string, body: object) =>
  ctx.http().post(url(id, path)).set(salon.owner.auth).send(body);

const sell = async (amountGrosze: number) =>
  (
    await ctx
      .http()
      .post(`${salon.base}/gift-vouchers`)
      .set(salon.owner.auth)
      .send({ amountGrosze })
      .expect(201)
  ).body as { id: string; code: string };

/** 80 zł with a 5 zł tip: 50 zł from the voucher, the rest by card, the tip paid from the till. */
const split = (voucherCode: string) => ({
  method: 'voucher',
  voucherCode,
  voucherGrosze: 5000,
  restMethod: 'card',
  tipGrosze: 500,
  payTipNow: true,
  totalGrosze: 8500,
});

/** Everything a payment writes. */
async function money(id: string) {
  const [visit, vouchers, uses, till] = await Promise.all([
    visitRow(id),
    ctx.prisma.giftVoucher.findMany({ select: { balanceGrosze: true } }),
    ctx.prisma.giftVoucherUse.findMany({ select: { amountGrosze: true, undoneAt: true } }),
    ctx.prisma.tillMovement.findMany({ select: { kind: true, amountGrosze: true } }),
  ]);
  return { visit, vouchers, uses, till };
}

it('a visit the salon never accepted is not completed by itself and keeps the bonuses', async () => {
  const { appointmentId } = await bookOnline(ctx, salon, at(dayAhead(3), 10));
  const { customerId } = await visitRow(appointmentId);
  const program = await ctx.prisma.loyaltyProgram.create({
    data: { organizationId: salon.orgId, enabled: true },
  });
  const account = await ctx.prisma.loyaltyAccount.create({
    data: { customerId: customerId!, programId: program.id, balance: 2000, reservedGrosze: 1500 },
  });
  await ctx.prisma.appointment.update({
    where: { id: appointmentId },
    data: { approvalRequestedAt: new Date(), reservedBonusGrosze: 1500 },
  });
  await past(appointmentId);

  const worker = ctx.app.get(AutoCompleteService);
  expect(await worker.run()).toBe(0);
  const waiting = await visitRow(appointmentId);
  expect(waiting).toMatchObject({ status: 'confirmed', autoCompletedAt: null });
  const bonuses = () => ctx.prisma.loyaltyAccount.findUniqueOrThrow({ where: { id: account.id } });
  expect(await bonuses()).toMatchObject({ balance: 2000, reservedGrosze: 1500 });

  // The client came after all: accepted afterwards, the visit goes the usual way.
  await post(appointmentId, 'approve', { version: waiting.version }).expect(200);
  expect(await worker.run()).toBe(1);
  expect(await visitRow(appointmentId)).toMatchObject({ status: 'completed' });
  expect(await bonuses()).toMatchObject({ balance: 500, reservedGrosze: 0 });
});

it('two simultaneous split payments take the voucher, the tip and the bill once', async () => {
  const visit = await cameYesterday();
  const { code } = await sell(5000);
  const body = { version: visit.version, paid: true, checkout: split(code) };
  const results = await Promise.all([
    post(visit.id, 'payment', body),
    post(visit.id, 'payment', body),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expectError(results.find((r) => r.status === 409)!.body, 'VERSION_CONFLICT');
  expect(await money(visit.id)).toMatchObject({
    visit: { paymentMethod: 'card', checkoutMethod: 'card', tipGrosze: 500, tipPaidOut: true },
    vouchers: [{ balanceGrosze: 0 }],
    uses: [{ amountGrosze: 5000, undoneAt: null }],
    till: [{ kind: 'out', amountGrosze: 500 }],
  });

  // Two simultaneous refunds give everything back once.
  const undo = { version: visit.version + 1, paid: false };
  const undone = await Promise.all([
    post(visit.id, 'payment', undo),
    post(visit.id, 'payment', undo),
  ]);
  expect(undone.map((r) => r.status).sort()).toEqual([200, 409]);
  const after = await money(visit.id);
  expect(after).toMatchObject({
    visit: { paidAt: null, checkoutMethod: null, tipGrosze: 0, priceGrosze: visit.priceGrosze },
    vouchers: [{ balanceGrosze: 5000 }],
    uses: [{ amountGrosze: 5000, undoneAt: expect.any(Date) }],
  });
  expect(after.till.map((m) => m.kind).sort()).toEqual(['in', 'out']);
});

it.each([true, false])(
  'a failure at the end of a payment (paid: %s) changes no money',
  async (paid) => {
    const visit = await cameYesterday();
    const { code } = await sell(5000);
    const pay = (version: number) => ({ version, paid: true, checkout: split(code) });
    if (!paid) await post(visit.id, 'payment', pay(visit.version)).expect(200);
    const before = await money(visit.id);
    const body = paid ? pay(visit.version) : { version: before.visit.version, paid: false };
    // The history is the last thing written.
    const event = vi
      .spyOn(ctx.app.get(AppointmentWriter), 'event')
      .mockRejectedValueOnce(new Error('connection lost'));
    try {
      await post(visit.id, 'payment', body).expect(500);
    } finally {
      event.mockRestore();
    }
    expect(await money(visit.id)).toEqual(before);
    await post(visit.id, 'payment', body).expect(200);
  },
);

it('a payment and "did not come" at once never leave a paid no-show', async () => {
  const visit = await cameYesterday();
  const { code } = await sell(5000);
  const [paid, missed] = await Promise.all([
    post(visit.id, 'payment', { version: visit.version, paid: true, checkout: split(code) }),
    post(visit.id, 'status', { version: visit.version, status: 'no_show' }),
  ]);
  expect([paid.status, missed.status].sort()).toEqual([200, 409]);
  const after = await money(visit.id);
  if (paid.status === 200) {
    expect(after).toMatchObject({
      visit: { status: 'completed' },
      vouchers: [{ balanceGrosze: 0 }],
    });
  } else {
    expect(after).toMatchObject({
      visit: { status: 'no_show', paidAt: null, tipGrosze: 0 },
      vouchers: [{ balanceGrosze: 5000 }],
      uses: [],
      till: [],
    });
  }
});
