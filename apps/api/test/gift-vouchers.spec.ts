import type { Response, Test } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Task 490: "Karty podarunkowe" — gift vouchers sold at the salon's till. */

let ctx: TestContext;
let owner: SignedInUser;
let staffUser: SignedInUser;
let base: string;
let locationId: string;
let slug: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com', 'Anna Owner');
  const created = await createOrgWithLocation(ctx, owner, 'Barber');
  locationId = created.locationId;
  slug = created.slug;
  base = `/v1/organizations/${created.orgId}/locations/${locationId}/gift-vouchers`;
  staffUser = await signUp(ctx, 'kasia@example.com', 'Kasia');
  await ctx.prisma.membership.create({
    data: {
      userId: staffUser.userId,
      organizationId: created.orgId,
      role: 'staff',
      locations: { create: [{ locationId }] },
    },
  });
});

const expectShape = (name: string, body: unknown) =>
  expect(registeredResponseSchema(name).safeParse(body).error).toBeUndefined();

type Voucher = {
  id: string;
  code: string;
  balanceGrosze: number;
  status: string;
  validUntil: string | null;
};

// Hold the row until each real HTTP request is queued behind the previous one.
async function queueOnRow(
  table: 'appointment' | 'gift_voucher',
  id: string,
  requests: Test[],
  beforeRelease?: () => void,
): Promise<Response[]> {
  const pending: Promise<Response>[] = [];
  await ctx.prisma.$transaction(
    async (tx) => {
      if (table === 'appointment') {
        await tx.$queryRaw`SELECT id FROM appointment WHERE id = ${id}::uuid FOR UPDATE`;
      } else {
        await tx.$queryRaw`SELECT id FROM gift_voucher WHERE id = ${id}::uuid FOR UPDATE`;
      }
      const waiting = async () => {
        const rows = await ctx.prisma.$queryRaw<unknown[]>`
          SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
            AND query LIKE ${'%' + table + '%'}`;
        return rows.length;
      };
      for (const request of requests) {
        pending.push(request.then((r) => r));
        await expect.poll(waiting, { timeout: 3000 }).toBe(pending.length);
      }
      beforeRelease?.();
    },
    { timeout: 10000 },
  );
  return Promise.all(pending);
}

describe('voucher sales and payments (C04)', () => {
  const sell = () => ctx.http().post(base).set(owner.auth).send({ amountGrosze: 5000 });
  const redeem = (id: string, amountGrosze = 1000) =>
    ctx.http().post(`${base}/${id}/redeem`).set(staffUser.auth).send({ amountGrosze });

  it('replays a lost sale response only with the same key', async () => {
    const sale = () => sell().set('Idempotency-Key', 'sale-retry');
    const first = await sale().expect(201);
    expect((await sale().expect(201)).body).toEqual(first.body);
    await sell().expect(201);
    await sell().expect(201);
    expect(await ctx.prisma.giftVoucher.count({ where: { locationId } })).toBe(3);
  });

  it('charges once for simultaneous retries and replays the original payment', async () => {
    const { id } = (await sell().expect(201)).body as Voucher;
    const pay = (amount = 1000) => redeem(id, amount).set('Idempotency-Key', 'payment-retry');
    const responses = await Promise.all([pay(), pay()]);
    const first = responses.find((r) => r.status === 200);
    expect(first).toBeDefined();
    for (const r of responses) {
      if (r.status === 409) expectError(r.body, 'REQUEST_IN_PROGRESS');
      else expect(r.body).toEqual(first!.body);
    }
    expect((await pay().expect(200)).body).toEqual(first!.body);
    expectError((await pay(2000).expect(422)).body, 'IDEMPOTENCY_KEY_REUSED');
    await redeem(id).expect(200);
    const last = await redeem(id).expect(200);
    expect(last.body.uses).toHaveLength(3);
    expect(last.body.voucher.balanceGrosze).toBe(2000);
  });

  it('does not replay voucher details after the employee loses access to this salon', async () => {
    const { id } = (await sell().expect(201)).body as Voucher;
    const pay = () => redeem(id).set('Idempotency-Key', 'payment-before-transfer');
    await pay().expect(200);
    await ctx.prisma.membershipLocation.deleteMany({
      where: { locationId, membership: { userId: staffUser.userId } },
    });
    await pay().expect(404);
    const after = await ctx.http().get(`${base}/${id}`).set(owner.auth).expect(200);
    expect(after.body.voucher.balanceGrosze).toBe(4000);
    expect(after.body.uses).toHaveLength(1);
  });

  it('spends the last balance once and reverses the payment once', async () => {
    const { id } = (await sell().expect(201)).body as Voucher;
    const both = await Promise.all([redeem(id, 5000), redeem(id, 5000)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expectError(both.find((r) => r.status === 409)!.body, 'VOUCHER_BALANCE');
    const [use] = await ctx.prisma.giftVoucherUse.findMany({ where: { voucherId: id } });
    const undo = () => ctx.http().post(`${base}/${id}/uses/${use!.id}/undo`).set(owner.auth);
    await Promise.all([undo().expect(200), undo().expect(200)]);
    const after = await ctx.http().get(`${base}/${id}`).set(owner.auth).expect(200);
    expect(after.body.voucher.balanceGrosze).toBe(5000);
    expect(after.body.uses).toMatchObject([{ undoneByName: 'Anna Owner' }]);
  });

  it.each(['redeem', 'undo'] as const)(
    'refuses a pending %s when cancellation wins',
    async (action) => {
      const { id } = (await sell().expect(201)).body as Voucher;
      const paid = await redeem(id).expect(200);
      const cancel = ctx.http().post(`${base}/${id}/cancel`).set(owner.auth);
      const change =
        action === 'redeem'
          ? redeem(id)
          : ctx.http().post(`${base}/${id}/uses/${paid.body.uses[0].id}/undo`).set(owner.auth);
      const [cancelled, result] = await queueOnRow('gift_voucher', id, [cancel, change]);
      expect(cancelled!.status).toBe(200);
      expect(result!.status).toBe(409);
      expectError(result!.body, 'VOUCHER_CANCELLED');
      const after = await ctx.http().get(`${base}/${id}`).set(owner.auth).expect(200);
      expect(after.body.voucher).toMatchObject({ status: 'cancelled', balanceGrosze: 4000 });
      expect(after.body.uses).toEqual(paid.body.uses);
    },
  );

  it('uses the salon day when the voucher lock is acquired, including the last minute', async () => {
    const zone = 'Europe/Warsaw';
    const today = localToday(Date.now(), zone);
    const midnight = zonedToInstant(today, 0, zone);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(midnight - 1000);
    try {
      const sold = await ctx
        .http()
        .post(base)
        .set(owner.auth)
        .send({ amountGrosze: 5000, validUntil: addDays(today, -1) })
        .expect(201);
      const { id } = sold.body as Voucher;
      await redeem(id, 1).expect(200);
      const [result] = await queueOnRow('gift_voucher', id, [redeem(id, 1)], () =>
        clock.mockReturnValue(midnight),
      );
      expect(result!.status).toBe(409);
      expectError(result!.body, 'VOUCHER_EXPIRED');
      const after = await ctx.http().get(`${base}/${id}`).set(owner.auth).expect(200);
      expect(after.body.voucher).toMatchObject({ status: 'expired', balanceGrosze: 4999 });
      expect(after.body.uses).toHaveLength(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('lists the oldest voucher and includes it in both totals beyond 500 sales', async () => {
    const today = localToday(Date.now(), 'Europe/Warsaw');
    await ctx.prisma.giftVoucher.createMany({
      data: Array.from({ length: 501 }, (_, i) => ({
        locationId,
        code: String(i).padStart(8, 'A'),
        createdAt: new Date(1700000000000 + i),
        amountGrosze: 100,
        balanceGrosze: 100,
        validUntil: i === 0 ? new Date(today) : null,
      })),
    });
    const list = await ctx.http().get(base).set(owner.auth).expect(200);
    expectShape('GiftVoucherList', list.body);
    expect(list.body.vouchers).toHaveLength(501);
    expect(list.body.vouchers.at(-1)).toMatchObject({ code: 'AAAAAAA0', status: 'active' });
    expect(list.body.activeBalanceGrosze).toBe(50100);
    expect(list.body.expiringSoon).toMatchObject({ count: 1, balanceGrosze: 100 });
  });
});

describe('gift vouchers (task 490)', () => {
  it('sells a voucher, takes payments in parts until nothing is left', async () => {
    const created = await ctx
      .http()
      .post(base)
      .set(owner.auth)
      .send({ amountGrosze: 20000, recipient: 'Jan Kowalski', note: 'Na urodziny' })
      .expect(201);
    expectShape('GiftVoucher', created.body);
    const voucher = created.body as Voucher & { soldByName: string; soldDate: string };
    expect(voucher).toMatchObject({
      amountGrosze: 20000,
      balanceGrosze: 20000,
      status: 'active',
      validUntil: null,
      recipient: 'Jan Kowalski',
      note: 'Na urodziny',
      soldByName: 'Anna Owner',
      cancelledAt: null,
    });
    expect(voucher.code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
    expect(voucher.soldDate).toBe(localToday(Date.now(), 'Europe/Warsaw'));

    // The specialist at the till finds it by the code (any case, spaces and dashes)…
    const typed = `${voucher.code.slice(0, 4).toLowerCase()}-${voucher.code.slice(4)} `;
    const found = await ctx
      .http()
      .get(`${base}/code/${encodeURIComponent(typed)}`)
      .set(staffUser.auth)
      .expect(200);
    expectShape('GiftVoucherDetails', found.body);
    expect(found.body).toMatchObject({ voucher: { id: voucher.id }, uses: [] });
    await ctx.http().get(`${base}/code/ZZZZZZZZ`).set(staffUser.auth).expect(404);

    // …and takes a payment with it.
    const redeem = (amountGrosze: number, auth = staffUser.auth, id = voucher.id) =>
      ctx.http().post(`${base}/${id}/redeem`).set(auth).send({ amountGrosze, note: 'Strzyżenie' });
    const first = await redeem(12000).expect(200);
    expectShape('GiftVoucherDetails', first.body);
    expect(first.body.voucher).toMatchObject({ balanceGrosze: 8000, status: 'active' });
    expect(first.body.uses).toMatchObject([
      { amountGrosze: 12000, note: 'Strzyżenie', byName: 'Kasia' },
    ]);

    // More than is left is refused and nothing changes.
    expectError((await redeem(8001).expect(409)).body, 'VOUCHER_BALANCE');
    await redeem(0).expect(400);
    await redeem(-1).expect(400);

    // Two payments at the same moment never use more than is left.
    const both = await Promise.all([redeem(5000), redeem(5000)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const last = await redeem(3000).expect(200);
    expect(last.body.voucher).toMatchObject({ balanceGrosze: 0, status: 'used' });
    expect((last.body.uses as unknown[]).length).toBe(3);
    expectError((await redeem(1).expect(409)).body, 'VOUCHER_BALANCE');

    // The list: owners and managers, newest first, with what is left on the active ones.
    const second = (
      await ctx.http().post(base).set(owner.auth).send({ amountGrosze: 15000 }).expect(201)
    ).body as Voucher;
    expect(second.code).not.toBe(voucher.code);
    const list = await ctx.http().get(base).set(owner.auth).expect(200);
    expectShape('GiftVoucherList', list.body);
    expect(list.body.vouchers.map((v: Voucher) => v.id)).toEqual([second.id, voucher.id]);
    expect(list.body.activeBalanceGrosze).toBe(15000);
    await ctx.http().get(base).set(staffUser.auth).expect(403);
    await ctx.http().post(base).set(staffUser.auth).send({ amountGrosze: 5000 }).expect(403);
  });

  it('refuses expired and cancelled vouchers', async () => {
    const today = localToday(Date.now(), 'Europe/Warsaw');
    await ctx
      .http()
      .post(base)
      .set(owner.auth)
      .send({ amountGrosze: 5000, validUntil: addDays(today, -1) })
      .expect(400)
      .then((r) => expectError(r.body, 'VOUCHER_DATE_PAST'));
    await ctx.http().post(base).set(owner.auth).send({ amountGrosze: 50 }).expect(400);

    const lastDay = (
      await ctx
        .http()
        .post(base)
        .set(owner.auth)
        .send({ amountGrosze: 5000, validUntil: today })
        .expect(201)
    ).body as Voucher;
    expect(lastDay).toMatchObject({ validUntil: today, status: 'active' });
    // Its last day passes.
    await ctx.prisma.giftVoucher.update({
      where: { id: lastDay.id },
      data: { validUntil: new Date(`${addDays(today, -1)}T00:00:00.000Z`) },
    });
    const expired = await ctx
      .http()
      .post(`${base}/${lastDay.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 100 })
      .expect(409);
    expectError(expired.body, 'VOUCHER_EXPIRED');

    const sold = (
      await ctx.http().post(base).set(owner.auth).send({ amountGrosze: 7000 }).expect(201)
    ).body as Voucher;
    await ctx.http().post(`${base}/${sold.id}/cancel`).set(staffUser.auth).expect(403);
    const cancelled = await ctx
      .http()
      .post(`${base}/${sold.id}/cancel`)
      .set(owner.auth)
      .expect(200);
    expectShape('GiftVoucher', cancelled.body);
    expect(cancelled.body.status).toBe('cancelled');
    const refused = await ctx
      .http()
      .post(`${base}/${sold.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 100 })
      .expect(409);
    expectError(refused.body, 'VOUCHER_CANCELLED');

    const list = await ctx.http().get(base).set(owner.auth).expect(200);
    expect(Object.fromEntries(list.body.vouchers.map((v: Voucher) => [v.id, v.status]))).toEqual({
      [lastDay.id]: 'expired',
      [sold.id]: 'cancelled',
    });
    expect(list.body.activeBalanceGrosze).toBe(0);
  });

  it('"Zmień kartę podarunkową": owners and managers move the last day and fix who it is for (task 498)', async () => {
    const today = localToday(Date.now(), 'Europe/Warsaw');
    const sold = (
      await ctx
        .http()
        .post(base)
        .set(owner.auth)
        .send({ amountGrosze: 10000, validUntil: today, recipient: 'Jan', note: 'Na urodziny' })
        .expect(201)
    ).body as Voucher;
    // Its last day passes: it cannot be used…
    await ctx.prisma.giftVoucher.update({
      where: { id: sold.id },
      data: { validUntil: new Date(`${addDays(today, -1)}T00:00:00.000Z`) },
    });
    await ctx
      .http()
      .post(`${base}/${sold.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 100 })
      .expect(409);
    // …until the salon gives it more time.
    const later = addDays(today, 30);
    await ctx
      .http()
      .patch(`${base}/${sold.id}`)
      .set(staffUser.auth)
      .send({ validUntil: later })
      .expect(403);
    const extended = await ctx
      .http()
      .patch(`${base}/${sold.id}`)
      .set(owner.auth)
      .send({ validUntil: later, recipient: 'Jan Kowalski' })
      .expect(200);
    expectShape('GiftVoucher', extended.body);
    expect(extended.body).toMatchObject({
      validUntil: later,
      recipient: 'Jan Kowalski',
      note: 'Na urodziny',
      status: 'active',
      amountGrosze: 10000,
      balanceGrosze: 10000,
    });
    await ctx
      .http()
      .post(`${base}/${sold.id}/redeem`)
      .set(staffUser.auth)
      .send({ amountGrosze: 2500 })
      .expect(200);

    // null clears: no last day, no note.
    const cleared = await ctx
      .http()
      .patch(`${base}/${sold.id}`)
      .set(owner.auth)
      .send({ validUntil: null, note: null })
      .expect(200);
    expect(cleared.body).toMatchObject({
      validUntil: null,
      note: null,
      recipient: 'Jan Kowalski',
      balanceGrosze: 7500,
    });

    await ctx
      .http()
      .patch(`${base}/${sold.id}`)
      .set(owner.auth)
      .send({ validUntil: addDays(today, -1) })
      .expect(400)
      .then((r) => expectError(r.body, 'VOUCHER_DATE_PAST'));
    await ctx.http().patch(`${base}/${sold.id}`).set(owner.auth).send({}).expect(400);
    // Task 550: how it was paid, fixed and cleared; other fields stay.
    const paid = await ctx
      .http()
      .patch(`${base}/${sold.id}`)
      .set(owner.auth)
      .send({ paymentMethod: 'blik' })
      .expect(200);
    expect(paid.body).toMatchObject({ paymentMethod: 'blik', recipient: 'Jan Kowalski' });
    await ctx
      .http()
      .patch(`${base}/${sold.id}`)
      .set(owner.auth)
      .send({ paymentMethod: 'cheque' })
      .expect(400);
    const unpaid = await ctx
      .http()
      .patch(`${base}/${sold.id}`)
      .set(owner.auth)
      .send({ paymentMethod: null })
      .expect(200);
    expect(unpaid.body.paymentMethod).toBeNull();
    // The amount is not changed here.
    const ignored = await ctx
      .http()
      .patch(`${base}/${sold.id}`)
      .set(owner.auth)
      .send({ recipient: 'Ola', amountGrosze: 99999 })
      .expect(200);
    expect(ignored.body).toMatchObject({ recipient: 'Ola', amountGrosze: 10000 });

    await ctx.http().post(`${base}/${sold.id}/cancel`).set(owner.auth).expect(200);
    await ctx
      .http()
      .patch(`${base}/${sold.id}`)
      .set(owner.auth)
      .send({ validUntil: later })
      .expect(409)
      .then((r) => expectError(r.body, 'VOUCHER_CANCELLED'));
  });

  it('"Wygasają w ciągu 30 dni": the valid vouchers that end within 30 days (task 501)', async () => {
    const today = localToday(Date.now(), 'Europe/Warsaw');
    const sell = async (amountGrosze: number, validUntil: string | null) =>
      (await ctx.http().post(base).set(owner.auth).send({ amountGrosze, validUntil }).expect(201))
        .body as Voucher;
    const empty = await ctx.http().get(base).set(owner.auth).expect(200);
    expect(empty.body.expiringSoon).toEqual({
      until: addDays(today, 30),
      count: 0,
      balanceGrosze: 0,
    });
    await sell(5000, today); // its last day is today
    const part = await sell(8000, addDays(today, 30)); // the 30th day still counts
    await sell(9000, addDays(today, 31)); // not yet
    await sell(4000, null); // no end
    const cancelled = await sell(3000, addDays(today, 10));
    await ctx.http().post(`${base}/${cancelled.id}/cancel`).set(owner.auth).expect(200);
    const used = await sell(2000, addDays(today, 10));
    await ctx
      .http()
      .post(`${base}/${used.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 2000 })
      .expect(200);
    const expired = await sell(6000, today);
    await ctx.prisma.giftVoucher.update({
      where: { id: expired.id },
      data: { validUntil: new Date(`${addDays(today, -1)}T00:00:00.000Z`) },
    });
    await ctx
      .http()
      .post(`${base}/${part.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 1500 })
      .expect(200);

    const list = await ctx.http().get(base).set(owner.auth).expect(200);
    expectShape('GiftVoucherList', list.body);
    expect(list.body.expiringSoon).toEqual({
      until: addDays(today, 30),
      count: 2,
      balanceGrosze: 5000 + 6500,
    });
  });

  it('"Cofnij płatność": owners and managers undo a payment noted by mistake (task 530)', async () => {
    const sold = (
      await ctx.http().post(base).set(owner.auth).send({ amountGrosze: 10000 }).expect(201)
    ).body as Voucher;
    const paid = await ctx
      .http()
      .post(`${base}/${sold.id}/redeem`)
      .set(staffUser.auth)
      .send({ amountGrosze: 10000, note: 'Pomyłka' })
      .expect(200);
    expect(paid.body.voucher).toMatchObject({ balanceGrosze: 0, status: 'used' });
    const use = paid.body.uses[0] as { id: string };
    expect(paid.body.uses[0]).toMatchObject({ undoneDate: null, undoneByName: null });
    const undo = (auth = owner.auth, id = sold.id, useId = use.id) =>
      ctx.http().post(`${base}/${id}/uses/${useId}/undo`).set(auth);

    // The specialist cannot undo a payment.
    await undo(staffUser.auth).expect(403);
    const undone = await undo().expect(200);
    expectShape('GiftVoucherDetails', undone.body);
    expect(undone.body.voucher).toMatchObject({ balanceGrosze: 10000, status: 'active' });
    expect(undone.body.uses).toMatchObject([
      {
        id: use.id,
        amountGrosze: 10000,
        note: 'Pomyłka',
        byName: 'Kasia',
        undoneDate: localToday(Date.now(), 'Europe/Warsaw'),
        undoneByName: 'Anna Owner',
      },
    ]);
    // Again — or two at the same moment — the amount goes back only once.
    await Promise.all([undo().expect(200), undo().expect(200)]);
    const after = await ctx.http().get(`${base}/${sold.id}`).set(owner.auth).expect(200);
    expect(after.body.voucher.balanceGrosze).toBe(10000);

    // The right payment, then the report counts only it.
    await ctx
      .http()
      .post(`${base}/${sold.id}/redeem`)
      .set(staffUser.auth)
      .send({ amountGrosze: 4000 })
      .expect(200);
    const today = localToday(Date.now(), 'Europe/Warsaw');
    const report = await ctx
      .http()
      .get(base.replace('/gift-vouchers', '/reports'))
      .query({ from: today, to: today })
      .set(owner.auth)
      .expect(200);
    expect(report.body.giftVouchers).toMatchObject({ payments: 1, paidGrosze: 4000 });

    // Unknown payment, or a payment of another voucher → 404.
    const other = (
      await ctx.http().post(base).set(owner.auth).send({ amountGrosze: 5000 }).expect(201)
    ).body as Voucher;
    await undo(owner.auth, other.id).expect(404);
    await undo(owner.auth, sold.id, '0190a000-0000-7000-8000-000000000000').expect(404);
    await undo(owner.auth, sold.id, 'nope').expect(404);

    // A cancelled voucher stays as it is.
    await ctx.http().post(`${base}/${sold.id}/cancel`).set(owner.auth).expect(200);
    const last = (await ctx.http().get(`${base}/${sold.id}`).set(owner.auth).expect(200)).body
      .uses[0] as { id: string };
    expectError((await undo(owner.auth, sold.id, last.id).expect(409)).body, 'VOUCHER_CANCELLED');
  });

  it('keeps the vouchers of each salon to itself', async () => {
    const voucher = (
      await ctx.http().post(base).set(owner.auth).send({ amountGrosze: 9000 }).expect(201)
    ).body as Voucher;
    const other = await signUp(ctx, 'other@example.com');
    const theirs = await createOrgWithLocation(ctx, other, 'Other');
    const theirBase = `/v1/organizations/${theirs.orgId}/locations/${theirs.locationId}/gift-vouchers`;
    // Another salon cannot reach ours, not even through its own address.
    await ctx.http().get(`${base}/${voucher.id}`).set(other.auth).expect(404);
    await ctx.http().get(`${theirBase}/${voucher.id}`).set(other.auth).expect(404);
    await ctx.http().get(`${theirBase}/code/${voucher.code}`).set(other.auth).expect(404);
    await ctx
      .http()
      .post(`${theirBase}/${voucher.id}/redeem`)
      .set(other.auth)
      .send({ amountGrosze: 100 })
      .expect(404);
    await ctx.http().post(`${theirBase}/${voucher.id}/cancel`).set(other.auth).expect(404);
    const paid = await ctx
      .http()
      .post(`${base}/${voucher.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 1000 })
      .expect(200);
    const useId = (paid.body.uses[0] as { id: string }).id;
    await ctx
      .http()
      .post(`${theirBase}/${voucher.id}/uses/${useId}/undo`)
      .set(other.auth)
      .expect(404);
    await ctx
      .http()
      .patch(`${theirBase}/${voucher.id}`)
      .set(other.auth)
      .send({ recipient: 'X' })
      .expect(404);
    const mine = await ctx.http().get(`${base}/${voucher.id}`).set(owner.auth).expect(200);
    expect(mine.body.voucher.balanceGrosze).toBe(8000);
    expect((await ctx.http().get(theirBase).set(other.auth).expect(200)).body.vouchers).toEqual([]);
  });
});

describe('"Karty podarunkowe" in the report (task 493)', () => {
  it('counts the vouchers sold and the payments of the period, and what is left today', async () => {
    const sell = async (amountGrosze: number) =>
      (await ctx.http().post(base).set(owner.auth).send({ amountGrosze }).expect(201))
        .body as Voucher;
    const a = await sell(20000);
    const b = await sell(10000);
    const c = await sell(5000);
    await ctx.http().post(`${base}/${c.id}/cancel`).set(owner.auth).expect(200);
    await ctx
      .http()
      .post(`${base}/${a.id}/redeem`)
      .set(staffUser.auth)
      .send({ amountGrosze: 12000 })
      .expect(200);
    await ctx
      .http()
      .post(`${base}/${b.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 10000 })
      .expect(200);
    // A voucher sold long ago: not sold in the period, but what is left on it counts today.
    const old = await sell(3000);
    await ctx.prisma.giftVoucher.update({
      where: { id: old.id },
      data: { createdAt: new Date('2025-01-15T12:00:00Z') },
    });

    const today = localToday(Date.now(), 'Europe/Warsaw');
    const reports = base.replace('/gift-vouchers', '/reports');
    const report = await ctx
      .http()
      .get(reports)
      .query({ from: addDays(today, -6), to: today })
      .set(owner.auth)
      .expect(200);
    expectShape('SalonReport', report.body);
    expect(report.body.giftVouchers).toEqual({
      sold: 2,
      soldGrosze: 30000,
      payments: 2,
      paidGrosze: 22000,
      activeBalanceGrosze: 8000 + 3000,
      soldByPayment: [{ method: 'unknown', sold: 2, soldGrosze: 30000 }],
      expired: 0,
      expiredGrosze: 0,
    });

    // A period without them: nothing sold or paid, what is left today is the same.
    const earlier = await ctx
      .http()
      .get(reports)
      .query({ from: '2025-02-01', to: '2025-02-28' })
      .set(owner.auth)
      .expect(200);
    expect(earlier.body.giftVouchers).toEqual({
      sold: 0,
      soldGrosze: 0,
      payments: 0,
      paidGrosze: 0,
      activeBalanceGrosze: 11000,
      soldByPayment: [],
      expired: 0,
      expiredGrosze: 0,
    });
  });

  it('splits the vouchers sold by how they were paid and counts what expired (task 551)', async () => {
    const sell = async (amountGrosze: number, paymentMethod?: string) =>
      (
        await ctx
          .http()
          .post(base)
          .set(owner.auth)
          .send({ amountGrosze, ...(paymentMethod ? { paymentMethod } : {}) })
          .expect(201)
      ).body as Voucher;
    await sell(10000, 'cash');
    await sell(5000, 'cash');
    await sell(20000, 'card');
    await sell(30000);
    const cancelled = await sell(40000, 'blik');
    await ctx.http().post(`${base}/${cancelled.id}/cancel`).set(owner.auth).expect(200);

    const today = localToday(Date.now(), 'Europe/Warsaw');
    // Sold long ago (outside the period), the last day was two days ago: 7000 left on it.
    const gone = await sell(9000);
    await ctx
      .http()
      .post(`${base}/${gone.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 2000 })
      .expect(200);
    const old = new Date('2025-01-15T12:00:00Z');
    const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
    await ctx.prisma.giftVoucher.update({
      where: { id: gone.id },
      data: { createdAt: old, validUntil: day(addDays(today, -2)) },
    });
    // The last day is today: it may still be used, so it has not expired.
    const lastDay = await sell(4000);
    await ctx.prisma.giftVoucher.update({
      where: { id: lastDay.id },
      data: { createdAt: old, validUntil: day(today) },
    });
    // Used up before its last day, or cancelled: nothing was lost.
    const used = await sell(1000);
    await ctx
      .http()
      .post(`${base}/${used.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 1000 })
      .expect(200);
    const gave = await sell(6000);
    await ctx.http().post(`${base}/${gave.id}/cancel`).set(owner.auth).expect(200);
    for (const id of [used.id, gave.id]) {
      await ctx.prisma.giftVoucher.update({
        where: { id },
        data: { createdAt: old, validUntil: day(addDays(today, -1)) },
      });
    }
    // Expired before the period: not in this report.
    const before = await sell(8000);
    await ctx.prisma.giftVoucher.update({
      where: { id: before.id },
      data: { createdAt: old, validUntil: day(addDays(today, -30)) },
    });

    const reports = base.replace('/gift-vouchers', '/reports');
    const report = await ctx
      .http()
      .get(reports)
      .query({ from: addDays(today, -6), to: today })
      .set(owner.auth)
      .expect(200);
    expectShape('SalonReport', report.body);
    expect(report.body.giftVouchers).toMatchObject({
      sold: 4,
      soldGrosze: 65000,
      soldByPayment: [
        { method: 'card', sold: 1, soldGrosze: 20000 },
        { method: 'cash', sold: 2, soldGrosze: 15000 },
        { method: 'unknown', sold: 1, soldGrosze: 30000 },
      ],
      expired: 1,
      expiredGrosze: 7000,
    });

    // The month it expired before: counted there.
    const month = await ctx
      .http()
      .get(reports)
      .query({ from: addDays(today, -40), to: addDays(today, -20) })
      .set(owner.auth)
      .expect(200);
    expect(month.body.giftVouchers).toMatchObject({
      soldByPayment: [],
      expired: 1,
      expiredGrosze: 8000,
    });
  });
});

describe('"CSV kart podarunkowych" (task 494)', () => {
  const csv = (auth: Record<string, string>, locale?: string) =>
    ctx
      .http()
      .get(`${base}/export.csv`)
      .query(locale ? { locale } : {})
      .set(auth)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => done(null, text));
      });

  const rows = (text: string): string[][] =>
    text
      .replace(/^\uFEFF/, '')
      .trimEnd()
      .split('\r\n')
      .map((line) => line.split(';').map((c) => c.replace(/^"|"$/g, '')));

  it('lists every voucher, oldest first, with what was used and what is left', async () => {
    const first = (
      await ctx
        .http()
        .post(base)
        .set(owner.auth)
        .send({
          amountGrosze: 20000,
          recipient: 'Jan Kowalski',
          note: 'Na urodziny',
          paymentMethod: 'cash',
        })
        .expect(201)
    ).body as Voucher;
    await ctx
      .http()
      .post(`${base}/${first.id}/redeem`)
      .set(staffUser.auth)
      .send({ amountGrosze: 5050 })
      .expect(200);
    const lastDay = addDays(localToday(Date.now(), 'Europe/Warsaw'), 30);
    const second = (
      await ctx
        .http()
        .post(base)
        .set(owner.auth)
        .send({ amountGrosze: 10000, validUntil: lastDay })
        .expect(201)
    ).body as Voucher;
    await ctx.http().post(`${base}/${second.id}/cancel`).set(owner.auth).expect(200);

    const res = await csv(owner.auth).expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="vouchers-.+\.csv"/);
    const text = res.body as string;
    expect(text.startsWith('\uFEFF')).toBe(true);
    const today = localToday(Date.now(), 'Europe/Warsaw');
    expect(rows(text)).toEqual([
      [
        'Kod',
        'Data sprzedaży',
        'Sprzedał(a)',
        'Dla kogo',
        'Kwota',
        'Wykorzystano',
        'Pozostało',
        'Ważna do',
        'Status',
        'Notatka',
        'Sposób płatności',
      ],
      [
        first.code,
        today,
        'Anna Owner',
        'Jan Kowalski',
        '200,00',
        '50,50',
        '149,50',
        '',
        'Aktywna',
        'Na urodziny',
        'Gotówka',
      ],
      [
        second.code,
        today,
        'Anna Owner',
        '',
        '100,00',
        '0,00',
        '100,00',
        lastDay,
        'Anulowana',
        '',
        '',
      ],
    ]);

    const en = rows((await csv(owner.auth, 'en').expect(200)).body as string);
    expect(en[0]![0]).toBe('Code');
    expect(en[1]!.slice(4, 7)).toEqual(['200.00', '50.50', '149.50']);
    expect(en[2]![8]).toBe('Cancelled');
    expect(en[1]![10]).toBe('Cash');
    expect(en[0]![10]).toBe('Payment');
  });

  it('is for owners and managers only', async () => {
    await csv(staffUser.auth).expect(403);
    const empty = rows((await csv(owner.auth).expect(200)).body as string);
    expect(empty).toHaveLength(1);
  });
});

describe('"CSV płatności kartami podarunkowymi" (task 533)', () => {
  const csv = (auth: Record<string, string>, locale?: string, at = base) =>
    ctx
      .http()
      .get(`${at}/uses.csv`)
      .query(locale ? { locale } : {})
      .set(auth)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => done(null, text));
      });

  const rows = (text: string): string[][] =>
    text
      .replace(/^\uFEFF/, '')
      .trimEnd()
      .split('\r\n')
      .map((line) => line.split(';').map((c) => c.replace(/^"|"$/g, '')));

  it('lists every payment, oldest first, with the undone ones marked', async () => {
    const voucher = (
      await ctx
        .http()
        .post(base)
        .set(owner.auth)
        .send({ amountGrosze: 20000, recipient: 'Jan Kowalski' })
        .expect(201)
    ).body as Voucher;
    const pay = (amountGrosze: number, auth: Record<string, string>, note?: string) =>
      ctx
        .http()
        .post(`${base}/${voucher.id}/redeem`)
        .set(auth)
        .send({ amountGrosze, ...(note ? { note } : {}) })
        .expect(200);
    const first = await pay(5050, staffUser.auth, 'Strzyżenie');
    const firstUse = (first.body.uses as { id: string }[])[0]!;
    await ctx.prisma.giftVoucherUse.update({
      where: { id: firstUse.id },
      data: { createdAt: new Date('2026-03-02T09:15:00Z') },
    });
    const second = await pay(3000, owner.auth);
    const secondUse = (second.body.uses as { id: string; amountGrosze: number }[]).find(
      (u) => u.amountGrosze === 3000,
    )!;
    await ctx
      .http()
      .post(`${base}/${voucher.id}/uses/${secondUse.id}/undo`)
      .set(owner.auth)
      .expect(200);

    const res = await csv(owner.auth).expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename="voucher-payments-.+\.csv"/,
    );
    const today = localToday(Date.now(), 'Europe/Warsaw');
    const lines = rows(res.body as string);
    expect(lines[0]).toEqual([
      'Data',
      'Godzina',
      'Kod karty podarunkowej',
      'Dla kogo',
      'Kwota',
      'Za co',
      'Przyjął(a)',
      'Cofnięta',
      'Wizyta',
      'Specjalista wizyty',
    ]);
    expect(lines[1]).toEqual([
      '2026-03-02',
      '10:15',
      voucher.code,
      'Jan Kowalski',
      '50,50',
      'Strzyżenie',
      'Kasia',
      '',
      '',
      '',
    ]);
    expect(lines[2]!.slice(0, 1)).toEqual([today]);
    expect(lines[2]!.slice(2)).toEqual([
      voucher.code,
      'Jan Kowalski',
      '30,00',
      '',
      'Anna Owner',
      today,
      '',
      '',
    ]);
    expect(lines).toHaveLength(3);

    const en = rows((await csv(owner.auth, 'en').expect(200)).body as string);
    expect(en[0]![2]).toBe('Voucher code');
    expect(en[1]![4]).toBe('50.50');
  });

  it('is for owners and managers only, and only for the salon’s own vouchers', async () => {
    await csv(staffUser.auth).expect(403);
    const voucher = (
      await ctx.http().post(base).set(owner.auth).send({ amountGrosze: 9000 }).expect(201)
    ).body as Voucher;
    await ctx
      .http()
      .post(`${base}/${voucher.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 1000 })
      .expect(200);
    const other = await signUp(ctx, 'other@example.com');
    const theirs = await createOrgWithLocation(ctx, other, 'Other');
    const theirBase = `/v1/organizations/${theirs.orgId}/locations/${theirs.locationId}/gift-vouchers`;
    expect(
      rows((await csv(other.auth, undefined, theirBase).expect(200)).body as string),
    ).toHaveLength(1);
    await csv(other.auth, undefined, base).expect(404);
  });
});

describe('"Sprawdź kartę podarunkową" for the client (task 536)', () => {
  const sell = async (body: Record<string, unknown>) =>
    (await ctx.http().post(base).set(owner.auth).send(body).expect(201)).body as Voucher;
  const check = (code: string, onSlug = slug) =>
    ctx.http().get(`/v1/public/locations/${onSlug}/gift-vouchers/${encodeURIComponent(code)}`);

  it('shows what the voucher is worth and what is left — nothing about who it is for', async () => {
    const voucher = await sell({
      amountGrosze: 20000,
      recipient: 'Jan Kowalski',
      note: 'Na urodziny',
      validUntil: addDays(localToday(Date.now(), 'Europe/Warsaw'), 60),
    });
    // The salon page is not public yet: the code tells nothing.
    await check(voucher.code).expect(404);
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { onlineBookingEnabled: true },
    });

    await ctx
      .http()
      .post(`${base}/${voucher.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 5000 })
      .expect(200);
    const typed = `${voucher.code.slice(0, 4).toLowerCase()}-${voucher.code.slice(4)}`;
    const res = await check(typed).expect(200);
    expectShape('PublicGiftVoucher', res.body);
    expect(res.body).toEqual({
      code: voucher.code,
      amountGrosze: 20000,
      balanceGrosze: 15000,
      currency: 'PLN',
      validUntil: voucher.validUntil,
      status: 'active',
    });
    expect(JSON.stringify(res.body)).not.toContain('Kowalski');
    expect(JSON.stringify(res.body)).not.toContain('urodziny');

    // Unknown code, unknown salon, a too-short code.
    await check('ZZZZZZZZ').expect(404);
    await check(voucher.code, 'no-such-salon').expect(404);
    await check('AB').expect(400);

    // Cancelled by the salon.
    await ctx.http().post(`${base}/${voucher.id}/cancel`).set(owner.auth).expect(200);
    expect((await check(voucher.code).expect(200)).body.status).toBe('cancelled');
  });

  it('a voucher of another salon is not found on this salon page', async () => {
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { onlineBookingEnabled: true },
    });
    const other = await createOrgWithLocation(ctx, staffUser, 'Other');
    const foreign = (
      await ctx
        .http()
        .post(`/v1/organizations/${other.orgId}/locations/${other.locationId}/gift-vouchers`)
        .set(staffUser.auth)
        .send({ amountGrosze: 10000 })
        .expect(201)
    ).body as Voucher;
    await check(foreign.code).expect(404);
  });

  it('at most 20 checks an hour from one address, so codes cannot be guessed', async () => {
    await ctx.prisma.location.update({
      where: { id: locationId },
      data: { onlineBookingEnabled: true },
    });
    for (let i = 0; i < 20; i += 1) await check('ZZZZZZZZ').expect(404);
    const res = await check('ZZZZZZZZ').expect(429);
    expectError(res.body, 'RATE_LIMITED');
  });
});

it('"Sprawdź kartę podarunkową" in the salon: at most 20 checks an hour for one person', async () => {
  const check = (user: SignedInUser) => ctx.http().get(`${base}/code/ZZZZZZZZ`).set(user.auth);
  for (let i = 0; i < 20; i += 1) await check(staffUser).expect(404);
  expectError((await check(staffUser).expect(429)).body, 'RATE_LIMITED');
  // The whole salon has one address: a colleague is not stopped.
  await check(owner).expect(404);
});

describe('"Zapłać kartą podarunkową" in the visit card (task 540)', () => {
  let locBase: string;
  let kasiaVisit: string;
  let olaVisit: string;

  beforeEach(async () => {
    locBase = base.replace(/\/gift-vouchers$/, '');
    const serviceId = (
      await ctx
        .http()
        .post(`${locBase}/services`)
        .set(owner.auth)
        .send({ name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 })
        .expect(201)
    ).body.id as string;
    const staff = async (displayName: string) =>
      (
        await ctx
          .http()
          .post(`${locBase}/staff`)
          .set(owner.auth)
          .send({ displayName, serviceIds: [serviceId] })
          .expect(201)
      ).body.id as string;
    const kasiaId = await staff('Kasia');
    const olaId = await staff('Ola');
    await ctx.prisma.staffMember.update({
      where: { id: kasiaId },
      data: { userId: staffUser.userId },
    });
    const day = addDays(localToday(Date.now(), 'Europe/Warsaw'), 2);
    const book = async (staffId: string, hour: number) =>
      (
        await ctx
          .http()
          .post(`${locBase}/appointments`)
          .set(owner.auth)
          .send({
            serviceId,
            staffId,
            start: new Date(zonedToInstant(day, hour * 60, 'Europe/Warsaw')).toISOString(),
            allowOutsideHours: true,
            customer: { name: 'Jan Nowak', phone: '+48600000002' },
          })
          .expect(201)
      ).body.id as string;
    kasiaVisit = await book(kasiaId, 10);
    olaVisit = await book(olaId, 12);
  });

  it('E031 declines a 99,999,999.99 bill above the voucher balance without losing the visit', async () => {
    const where = { id: kasiaVisit };
    await ctx.prisma.appointment.update({
      where,
      data: { status: 'completed', priceGrosze: 9_999_999 },
    });
    const path = locBase + '/appointments/' + kasiaVisit;
    const product = await ctx
      .http()
      .post(locBase + '/products')
      .set(owner.auth)
      .send({ name: 'Set', priceGrosze: 10_000_000 })
      .expect(201);
    for (const quantity of [...Array<number>(10).fill(99), 9]) {
      await ctx
        .http()
        .post(path + '/products')
        .set(owner.auth)
        .send({ productId: product.body.id, quantity })
        .expect(201);
    }
    const { id, code } = (
      await ctx.http().post(base).set(owner.auth).send({ amountGrosze: 10_000_000 }).expect(201)
    ).body as Voucher;
    const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where });
    const pay = (checkout: object) =>
      ctx
        .http()
        .post(path + '/payment')
        .set(owner.auth)
        .send({
          version: visit.version,
          paid: true,
          checkout: { tipGrosze: 0, totalGrosze: 9_999_999_999, ...checkout },
        });
    const refused = await pay({ method: 'voucher', voucherCode: code }).expect(409);
    expectError(refused.body, 'VOUCHER_BALANCE');
    expect(await ctx.prisma.appointment.findUniqueOrThrow({ where })).toEqual(visit);
    expect(await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id } })).toMatchObject({
      balanceGrosze: 10_000_000,
    });
    expect(await ctx.prisma.giftVoucherUse.count({ where: { voucherId: id } })).toBe(0);
    await pay({ method: 'mixed', cashGrosze: 1 }).expect(200);
    const date = localToday(+visit.startAt, 'Europe/Warsaw');
    const net = await ctx
      .http()
      .get(locBase + '/reports/day-net')
      .set(owner.auth)
      .query({ date })
      .expect(200);
    expect(net.body).toMatchObject({
      revenueGrosze: 9_999_999_999,
      payments: [
        { method: 'card', amountGrosze: 9_999_999_998 },
        { method: 'cash', amountGrosze: 1 },
      ],
    });
  });

  it.each([8001, 8002])(
    'E031 uses exactly 8001 from a voucher worth %i, including the one-grosz tip',
    async (amountGrosze) => {
      const visit = await ctx.prisma.appointment.update({
        where: { id: kasiaVisit },
        data: { status: 'completed' },
      });
      const { id, code } = (
        await ctx.http().post(base).set(owner.auth).send({ amountGrosze }).expect(201)
      ).body as Voucher;
      await ctx
        .http()
        .post(locBase + '/appointments/' + kasiaVisit + '/payment')
        .set(owner.auth)
        .send({
          version: visit.version,
          paid: true,
          checkout: {
            method: 'voucher',
            voucherCode: code,
            tipGrosze: 1,
            payTipNow: false,
            totalGrosze: 8001,
          },
        })
        .expect(200);
      expect(
        await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id }, include: { uses: true } }),
      ).toMatchObject({
        balanceGrosze: amountGrosze - 8001,
        uses: [{ appointmentId: kasiaVisit, amountGrosze: 8001 }],
      });
      const date = localToday(+visit.startAt, 'Europe/Warsaw');
      const net = await ctx
        .http()
        .get(locBase + '/reports/day-net')
        .set(owner.auth)
        .query({ date })
        .expect(200);
      expect(net.body).toMatchObject({
        revenueGrosze: 8000,
        tipsGrosze: 1,
        payments: [{ method: 'voucher', amountGrosze: 8000 }],
      });
    },
  );

  it('C01 refuses another salon’s visit or voucher without charging either', async () => {
    const other = await signUp(ctx, 'other@example.com');
    const salon = await createOrgWithLocation(ctx, other, 'Other');
    const otherBase = `/v1/organizations/${salon.orgId}/locations/${salon.locationId}`;
    const sold = await ctx
      .http()
      .post(otherBase + '/gift-vouchers')
      .set(other.auth)
      .send({ amountGrosze: 8000 })
      .expect(201);
    const { id, code } = sold.body as Voucher;
    const where = { id: kasiaVisit };
    const visit = await ctx.prisma.appointment.update({ where, data: { status: 'completed' } });
    const pay = (salonBase: string, user: SignedInUser) =>
      ctx
        .http()
        .post(`${salonBase}/appointments/${kasiaVisit}/payment`)
        .set(user.auth)
        .send({
          version: visit.version,
          paid: true,
          checkout: { method: 'voucher', voucherCode: code, totalGrosze: 8000, tipGrosze: 0 },
        });
    await pay(otherBase, other).expect(404);
    expectError((await pay(locBase, owner).expect(409)).body, 'VOUCHER_BALANCE');
    expect(await ctx.prisma.appointment.findUniqueOrThrow({ where })).toEqual(visit);
    const after = await ctx
      .http()
      .get(otherBase + '/gift-vouchers/' + id)
      .set(other.auth)
      .expect(200);
    expect(after.body).toMatchObject({ voucher: { balanceGrosze: 8000 }, uses: [] });
  });

  it.each(['checkout', 'undo'] as const)(
    'F007 keeps the bill and voucher in sync when %s gets the visit lock first',
    async (first) => {
      const where = { id: kasiaVisit };
      const { version } = await ctx.prisma.appointment.update({
        where,
        data: { status: 'completed' },
      });
      const { id, code } = (
        await ctx.http().post(base).set(owner.auth).send({ amountGrosze: 8000 }).expect(201)
      ).body as Voucher;
      const partial = await ctx
        .http()
        .post(`${base}/${id}/redeem`)
        .set(owner.auth)
        .send({ appointmentId: kasiaVisit, amountGrosze: 3000 })
        .expect(200);
      const undo = () =>
        ctx.http().post(`${base}/${id}/uses/${partial.body.uses[0].id}/undo`).set(owner.auth);
      const payment = `${locBase}/appointments/${kasiaVisit}/payment`;
      const checkout = ctx
        .http()
        .post(payment)
        .set(owner.auth)
        .send({
          version,
          paid: true,
          checkout: { method: 'voucher', voucherCode: code, totalGrosze: 5000, tipGrosze: 0 },
        });
      const [winner, loser] = await queueOnRow(
        'appointment',
        kasiaVisit,
        first === 'checkout' ? [checkout, undo()] : [undo(), checkout],
      );
      expect(winner!.status).toBe(200);
      expect(loser!.status).toBe(409);
      expectError(loser!.body, first === 'checkout' ? 'VISIT_ALREADY_PAID' : 'VERSION_CONFLICT');
      const active = () =>
        ctx.prisma.giftVoucherUse.findMany({ where: { voucherId: id, undoneAt: null } });
      const balance = async () =>
        (await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id } })).balanceGrosze;
      const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where });
      if (first === 'checkout') {
        expect(visit.checkoutMethod).toBe('voucher');
        expect(await balance()).toBe(0);
        expect((await active()).map((u) => u.amountGrosze).sort()).toEqual([3000, 5000]);
        await ctx
          .http()
          .post(payment)
          .set(owner.auth)
          .send({ version: visit.version, paid: false })
          .expect(200);
        expect(await balance()).toBe(5000);
        await Promise.all([undo().expect(200), undo().expect(200)]);
      } else {
        expect(visit.paidAt).toBeNull();
      }
      expect(await balance()).toBe(8000);
      expect(await active()).toEqual([]);
    },
  );

  it('C01 charges and refunds once across two managers, returning the tip on the next till day', async () => {
    await ctx.prisma.membership.updateMany({
      where: { userId: staffUser.userId, locations: { some: { locationId } } },
      data: { role: 'manager' },
    });
    const { version } = await ctx.prisma.appointment.update({
      where: { id: kasiaVisit },
      data: { status: 'completed' },
    });
    const sold = await ctx
      .http()
      .post(base)
      .set(owner.auth)
      .send({ amountGrosze: 17000 })
      .expect(201);
    const { id, code } = sold.body as Voucher;
    const checkout = {
      method: 'voucher',
      voucherCode: code,
      tipGrosze: 201,
      payTipNow: true,
      totalGrosze: 8201,
    };
    const submit = (user: SignedInUser, current: number, paid: boolean) =>
      ctx
        .http()
        .post(`${locBase}/appointments/${kasiaVisit}/payment`)
        .set(user.auth)
        .send({ version: current, paid, checkout: paid ? checkout : undefined });
    const race = async (current: number, paid: boolean) => {
      const both = await Promise.all([
        submit(owner, current, paid),
        submit(staffUser, current, paid),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    };
    const balance = async () =>
      (await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id } })).balanceGrosze;
    const till = async (date: string) =>
      (
        await ctx
          .http()
          .get(locBase + '/reports/till-close')
          .query({ date })
          .set(owner.auth)
          .expect(200)
      ).body;
    const zone = 'Europe/Warsaw';
    const today = localToday(Date.now(), zone);
    const yesterday = addDays(today, -1);
    const midnight = zonedToInstant(today, 0, zone);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(midnight - 1000);
    try {
      await race(version, true);
      expect(await balance()).toBe(8799);
      clock.mockReturnValue(midnight);
      await race(version + 1, false);
      expect(await balance()).toBe(17000);
      expect(await till(yesterday)).toMatchObject({
        expectedCashGrosze: -201,
        movements: [{ kind: 'out', amountGrosze: 201 }],
      });
      expect(await till(today)).toMatchObject({
        expectedCashGrosze: 201,
        movements: [{ kind: 'in', amountGrosze: 201 }],
      });
      await submit(owner, version + 2, true).expect(200);
      expect(await balance()).toBe(8799);
      expect((await till(today)).expectedCashGrosze).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });

  it('C01 rejects checkout if the voucher expires while waiting for its lock', async () => {
    const zone = 'Europe/Warsaw';
    const today = localToday(Date.now(), zone);
    const midnight = zonedToInstant(today, 0, zone);
    const { version } = await ctx.prisma.appointment.update({
      where: { id: kasiaVisit },
      data: { status: 'completed' },
    });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(midnight - 1000);
    try {
      const sold = await ctx
        .http()
        .post(base)
        .set(owner.auth)
        .send({ amountGrosze: 8000, validUntil: addDays(today, -1) })
        .expect(201);
      const { id, code } = sold.body as Voucher;
      const pay = ctx
        .http()
        .post(`${locBase}/appointments/${kasiaVisit}/payment`)
        .set(owner.auth)
        .send({
          paid: true,
          version,
          checkout: {
            method: 'voucher',
            voucherCode: code,
            totalGrosze: 8000,
            tipGrosze: 0,
          },
        });
      const [result] = await queueOnRow('gift_voucher', id, [pay], () =>
        clock.mockReturnValue(midnight),
      );
      expect(result!.status).toBe(409);
      expectError(result!.body, 'VOUCHER_BALANCE');
      expect(
        await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: kasiaVisit } }),
      ).toMatchObject({ version, paidAt: null });
      expect(await ctx.prisma.giftVoucher.findUniqueOrThrow({ where: { id } })).toMatchObject({
        balanceGrosze: 8000,
      });
      expect(await ctx.prisma.giftVoucherUse.count({ where: { voucherId: id } })).toBe(0);
    } finally {
      clock.mockRestore();
    }
  });

  it.each(['cancel', 'reschedule'] as const)(
    'rechecks the visit after a concurrent %s (C04)',
    async (action) => {
      const sold = await ctx
        .http()
        .post(base)
        .set(owner.auth)
        .send({ amountGrosze: 5000 })
        .expect(201);
      const { id } = sold.body as Voucher;
      const visit = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: kasiaVisit } });
      const ola = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: olaVisit } });
      const change = ctx
        .http()
        .post(`${locBase}/appointments/${kasiaVisit}/${action}`)
        .set(owner.auth)
        .send(
          action === 'cancel'
            ? { version: visit.version, reason: 'Cancelled by client' }
            : {
                version: visit.version,
                staffId: ola.staffId,
                start: visit.startAt.toISOString(),
                allowOutsideHours: true,
              },
        );
      const pay = ctx
        .http()
        .post(`${base}/${id}/redeem`)
        .set(staffUser.auth)
        .send({ amountGrosze: 1000, appointmentId: kasiaVisit });
      const [changed, result] = await queueOnRow('appointment', kasiaVisit, [change, pay]);
      expect(changed!.status).toBe(200);
      if (action === 'cancel') {
        expect(result!.status).toBe(409);
        expectError(result!.body, 'VISIT_NOT_PAYABLE');
      } else {
        expect(result!.status).toBe(404);
      }
      const after = await ctx.http().get(`${base}/${id}`).set(owner.auth).expect(200);
      expect(after.body).toMatchObject({ voucher: { balanceGrosze: 5000 }, uses: [] });
    },
  );

  it('remembers the visit a payment was for and lists the payments in its card', async () => {
    const voucher = (
      await ctx.http().post(base).set(owner.auth).send({ amountGrosze: 20000 }).expect(201)
    ).body as Voucher;
    const payments = (visitId: string, auth = staffUser.auth) =>
      ctx.http().get(`${locBase}/appointments/${visitId}/gift-voucher-payments`).set(auth);

    const empty = await payments(kasiaVisit).expect(200);
    expectShape('VisitVoucherPayments', empty.body);
    expect(empty.body).toEqual({ payments: [], totalGrosze: 0 });

    // The specialist pays for her own visit with the voucher.
    const paid = await ctx
      .http()
      .post(`${base}/${voucher.id}/redeem`)
      .set(staffUser.auth)
      .send({ amountGrosze: 8000, appointmentId: kasiaVisit })
      .expect(200);
    expect(paid.body.voucher.balanceGrosze).toBe(12000);
    expect(paid.body.uses).toMatchObject([{ amountGrosze: 8000, appointmentId: kasiaVisit }]);
    // A payment at the till belongs to no visit.
    const till = await ctx
      .http()
      .post(`${base}/${voucher.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 1000 })
      .expect(200);
    expect(till.body.uses[0]).toMatchObject({ amountGrosze: 1000, appointmentId: null });
    await ctx
      .http()
      .post(`${base}/${voucher.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 2000, appointmentId: kasiaVisit })
      .expect(200);

    const listed = await payments(kasiaVisit).expect(200);
    expectShape('VisitVoucherPayments', listed.body);
    expect(listed.body).toMatchObject({
      payments: [
        { voucherId: voucher.id, code: voucher.code, amountGrosze: 8000, byName: 'Kasia' },
        { amountGrosze: 2000, byName: 'Anna Owner', undoneDate: null },
      ],
      totalGrosze: 10000,
    });

    // An undone payment stays in the list, marked, and leaves the total.
    const undoId = (listed.body.payments as { id: string }[])[1]!.id;
    await ctx.http().post(`${base}/${voucher.id}/uses/${undoId}/undo`).set(owner.auth).expect(200);
    const after = await payments(kasiaVisit, owner.auth).expect(200);
    expect(after.body.totalGrosze).toBe(8000);
    expect(after.body.payments[1].undoneDate).toBe(localToday(Date.now(), 'Europe/Warsaw'));
    expect((await payments(olaVisit, owner.auth).expect(200)).body.payments).toEqual([]);

    // Task 543: "CSV płatności kartami podarunkowymi" names the visit and its specialist; at the till — empty.
    const file = await ctx
      .http()
      .get(`${base}/uses.csv`)
      .set(owner.auth)
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => done(null, text));
      })
      .expect(200);
    const csvLines = (file.body as string)
      .replace(/^\uFEFF/, '')
      .trimEnd()
      .split('\r\n')
      .map((line) => line.split(';').map((c) => c.replace(/^"|"$/g, '')));
    const visitAt = `${addDays(localToday(Date.now(), 'Europe/Warsaw'), 2)} 10:00`;
    expect(csvLines.map((l) => [l[4], l[8], l[9]])).toEqual([
      ['Kwota', 'Wizyta', 'Specjalista wizyty'],
      ['80,00', visitAt, 'Kasia'],
      ['10,00', '', ''],
      ['20,00', visitAt, 'Kasia'],
    ]);
  });

  it('only for a visit the member works with, and nothing is taken otherwise', async () => {
    const voucher = (
      await ctx.http().post(base).set(owner.auth).send({ amountGrosze: 5000 }).expect(201)
    ).body as Voucher;
    // Kasia only looks at Ola's visits in the calendar: neither paying for one nor its payments.
    await ctx
      .http()
      .post(`${base}/${voucher.id}/redeem`)
      .set(staffUser.auth)
      .send({ amountGrosze: 1000, appointmentId: olaVisit })
      .expect(403);
    await ctx
      .http()
      .get(`${locBase}/appointments/${olaVisit}/gift-voucher-payments`)
      .set(staffUser.auth)
      .expect(403);
    await ctx
      .http()
      .post(`${base}/${voucher.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 1000, appointmentId: 'not-a-uuid' })
      .expect(400);

    // A visit of another salon is not found, and the voucher keeps its balance.
    const other = await signUp(ctx, 'other@example.com', 'Other Owner');
    const otherSalon = await createOrgWithLocation(ctx, other, 'Other');
    const otherBase = `/v1/organizations/${otherSalon.orgId}/locations/${otherSalon.locationId}`;
    const otherService = (
      await ctx
        .http()
        .post(`${otherBase}/services`)
        .set(other.auth)
        .send({ name: 'Broda', durationMinutes: 30, priceGrosze: 5000 })
        .expect(201)
    ).body.id as string;
    const otherStaff = (
      await ctx
        .http()
        .post(`${otherBase}/staff`)
        .set(other.auth)
        .send({ displayName: 'Piotr', serviceIds: [otherService] })
        .expect(201)
    ).body.id as string;
    const otherVisit = (
      await ctx
        .http()
        .post(`${otherBase}/appointments`)
        .set(other.auth)
        .send({
          serviceId: otherService,
          staffId: otherStaff,
          start: new Date(
            zonedToInstant(
              addDays(localToday(Date.now(), 'Europe/Warsaw'), 2),
              600,
              'Europe/Warsaw',
            ),
          ).toISOString(),
          allowOutsideHours: true,
          customer: { name: 'Adam', phone: '+48600000003' },
        })
        .expect(201)
    ).body.id as string;
    await ctx
      .http()
      .post(`${base}/${voucher.id}/redeem`)
      .set(owner.auth)
      .send({ amountGrosze: 1000, appointmentId: otherVisit })
      .expect(404);
    await ctx
      .http()
      .get(`${locBase}/appointments/${otherVisit}/gift-voucher-payments`)
      .set(owner.auth)
      .expect(404);
    const check = await ctx.http().get(`${base}/${voucher.id}`).set(owner.auth).expect(200);
    expect(check.body).toMatchObject({ voucher: { balanceGrosze: 5000 }, uses: [] });
  });

  it('task 611: only a booked or "came" visit can be paid — not a cancelled or missed one', async () => {
    const voucher = (
      await ctx.http().post(base).set(owner.auth).send({ amountGrosze: 5000 }).expect(201)
    ).body as Voucher;
    const pay = (appointmentId: string) =>
      ctx
        .http()
        .post(`${base}/${voucher.id}/redeem`)
        .set(owner.auth)
        .send({ amountGrosze: 1000, appointmentId });
    for (const status of ['cancelled', 'no_show'] as const) {
      await ctx.prisma.appointment.update({ where: { id: kasiaVisit }, data: { status } });
      expectError((await pay(kasiaVisit).expect(409)).body, 'VISIT_NOT_PAYABLE');
    }
    const check = await ctx.http().get(`${base}/${voucher.id}`).set(owner.auth).expect(200);
    expect(check.body).toMatchObject({ voucher: { balanceGrosze: 5000 }, uses: [] });
    // Marked "came" again: the payment goes through.
    await ctx.prisma.appointment.update({
      where: { id: kasiaVisit },
      data: { status: 'completed' },
    });
    const paid = await pay(kasiaVisit).expect(200);
    expect(paid.body.voucher.balanceGrosze).toBe(4000);
  });
});
