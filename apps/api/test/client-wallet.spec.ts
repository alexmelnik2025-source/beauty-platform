import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createClientSession } from '../src/client/client-session';
import type { ClientVoucher } from '../src/client/client-vouchers.responses';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, localToday } from '../src/scheduling/time';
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
 * "Wallet" (owner 26.12.2026): gift vouchers in the client's account, the salon's own bonus rules
 * and what paid for a visit.
 */

const ANNA = 'anna@example.com';
const PIOTR = 'piotr@example.com';
const WALLET = '/v1/client/gift-vouchers';
const HOUR = 3_600_000;

type Salon = {
  orgId: string;
  locationId: string;
  base: string;
  serviceId: string;
  staffId: string;
};
type Auth = Record<string, string>;

let ctx: TestContext;
let owner: SignedInUser;
let salon: Salon;
let anna: Auth;
let piotr: Auth;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

async function openSalon(user: SignedInUser, name: string): Promise<Salon> {
  const { orgId, locationId } = await createOrgWithLocation(ctx, user, name);
  const service = await ctx.prisma.service.create({
    data: { locationId, name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 10_000 },
  });
  const staff = await ctx.prisma.staffMember.create({
    data: { locationId, displayName: 'Kasia', services: { create: { serviceId: service.id } } },
  });
  return {
    orgId,
    locationId,
    base: `/v1/organizations/${orgId}/locations/${locationId}`,
    serviceId: service.id,
    staffId: staff.id,
  };
}

async function signIn(email: string): Promise<Auth> {
  const { token } = await ctx.prisma.$transaction((tx) =>
    createClientSession(tx, { email, clientType: 'mobile', userAgent: null }),
  );
  return { authorization: `Bearer ${token}` };
}

beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com', 'Olga Owner');
  salon = await openSalon(owner, 'Barber');
  anna = await signIn(ANNA);
  piotr = await signIn(PIOTR);
});

const voucher = (code: string, extra: object = {}, at = salon) =>
  ctx.prisma.giftVoucher.create({
    data: {
      locationId: at.locationId,
      code,
      amountGrosze: 30_000,
      balanceGrosze: 30_000,
      recipient: 'SECRET recipient',
      note: 'SECRET note',
      ...extra,
    },
  });

let slot = 0;
/** A completed, not yet paid visit of the client with this email. */
async function visit(email: string | null, extra: object = {}) {
  const customer = email
    ? await ctx.prisma.customer.upsert({
        where: { organizationId_email: { organizationId: salon.orgId, email } },
        create: { organizationId: salon.orgId, name: email, phone: '+48600100200', email },
        update: {},
      })
    : null;
  const startAt = new Date(Date.now() - 24 * HOUR - ++slot * HOUR);
  const endAt = new Date(+startAt + HOUR / 2);
  return ctx.prisma.appointment.create({
    data: {
      locationId: salon.locationId,
      staffId: salon.staffId,
      serviceId: salon.serviceId,
      customerId: customer?.id ?? null,
      status: 'completed',
      startAt,
      endAt,
      blockedUntil: endAt,
      source: 'manual',
      bufferMinutes: 0,
      durationMinutes: 30,
      priceGrosze: 10_000,
      ...extra,
    },
  });
}

const paid = (id: string, body: object) =>
  ctx.http().post(`${salon.base}/appointments/${id}/payment`).set(owner.auth).send(body);
/** "Рассчитать" with a voucher code. */
const checkout = (v: { id: string; version: number }, voucherCode: string) =>
  paid(v.id, {
    version: v.version,
    paid: true,
    checkout: { method: 'voucher', voucherCode, tipGrosze: 0, totalGrosze: 10_000 },
  });
/** "Zapłać kartą podarunkową" in the visit card, or at the till without a visit. */
const redeem = (voucherId: string, amountGrosze: number, appointmentId?: string) =>
  ctx
    .http()
    .post(`${salon.base}/gift-vouchers/${voucherId}/redeem`)
    .set(owner.auth)
    .send({ amountGrosze, note: 'SECRET use', ...(appointmentId ? { appointmentId } : {}) });
const add = (auth: Auth, code: string, locationId?: string) =>
  ctx.http().post(WALLET).set(auth).send({ code, locationId });

async function wallet(auth: Auth): Promise<ClientVoucher[]> {
  const { body } = await ctx.http().get(WALLET).set(auth).expect(200);
  expect(registeredResponseSchema('ClientVoucherList').safeParse(body).error).toBeUndefined();
  return body.items;
}

const linkedTo = async (id: string) =>
  (
    await ctx.prisma.giftVoucher.findUniqueOrThrow({
      where: { id },
      select: { person: { select: { email: true } } },
    })
  ).person?.email ?? null;

describe('a voucher that paid for a visit appears in the client’s account', () => {
  it('at checkout and with "pay with voucher" in the visit card', async () => {
    const first = await voucher('AAAA2222');
    const second = await voucher('BBBB2222');
    await checkout(await visit(ANNA), first.code).expect(200);
    await redeem(second.id, 4_000, (await visit(ANNA)).id).expect(200);
    expect((await wallet(anna)).map((v) => [v.code, v.balanceGrosze, v.uses.length])).toEqual([
      ['BBBB2222', 26_000, 1],
      ['AAAA2222', 20_000, 1],
    ]);
  });

  it('is not linked without an account, without a client or at the till', async () => {
    const v = await voucher('AAAA2222');
    await redeem(v.id, 1_000, (await visit('no-account@example.com')).id).expect(200);
    await redeem(v.id, 1_000, (await visit(null)).id).expect(200);
    await redeem(v.id, 1_000).expect(200);
    expect(await linkedTo(v.id)).toBeNull();
  });

  it('stays with the first account when it pays for someone else, and the salon still takes it', async () => {
    const v = await voucher('AAAA2222');
    await checkout(await visit(ANNA), v.code).expect(200);
    await checkout(await visit(PIOTR), v.code).expect(200);
    await redeem(v.id, 5_000, (await visit(PIOTR)).id).expect(200);
    expect(await linkedTo(v.id)).toBe(ANNA);
    expect(await wallet(piotr)).toEqual([]);
    expect((await wallet(anna))[0]!.balanceGrosze).toBe(5_000);
  });

  it('does not change anything when the payment is refused', async () => {
    const v = await voucher('AAAA2222', { balanceGrosze: 500 });
    expectError((await checkout(await visit(ANNA), v.code).expect(409)).body, 'VOUCHER_BALANCE');
    expect(await linkedTo(v.id)).toBeNull();
  });

  it('undone payments give the balance back and leave the history; the link stays', async () => {
    const v = await voucher('AAAA2222');
    const atCheckout = await visit(ANNA);
    await checkout(atCheckout, v.code).expect(200);
    const { version } = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: atCheckout.id },
    });
    await paid(atCheckout.id, { version, paid: false, reason: 'Pomyłka' }).expect(200);
    const inCard = await redeem(v.id, 4_000, (await visit(ANNA)).id).expect(200);
    await ctx
      .http()
      .post(`${salon.base}/gift-vouchers/${v.id}/uses/${inCard.body.uses[0].id}/undo`)
      .set(owner.auth)
      .expect(200);
    expect(await wallet(anna)).toMatchObject([
      { code: 'AAAA2222', balanceGrosze: 30_000, uses: [] },
    ]);
  });
});

describe('adding a voucher by its code', () => {
  it('puts it into the account once, in any letter case and with separators', async () => {
    const v = await voucher('AAAA2222', { validUntil: new Date('2099-12-27') });
    const { body } = await add(anna, 'aaaa-2222').expect(200);
    expect(registeredResponseSchema('ClientVoucherAdded').safeParse(body).error).toBeUndefined();
    expect(body).toEqual({
      chooseSalon: [],
      voucher: {
        id: v.id,
        salonName: expect.any(String),
        code: 'AAAA2222',
        amountGrosze: 30_000,
        balanceGrosze: 30_000,
        currency: 'PLN',
        validUntil: '2099-12-27',
        status: 'active',
        soldDate: localToday(Date.now(), 'Europe/Warsaw'),
        orderId: null,
        gift: null,
        canGive: false,
        uses: [],
      },
    });
    expect((await add(anna, 'AAAA 2222').expect(200)).body).toEqual(body);
    expect(await wallet(anna)).toHaveLength(1);
  });

  it('answers the same for another account’s voucher and for an unknown code', async () => {
    await voucher('AAAA2222');
    await add(anna, 'AAAA2222').expect(200);
    const taken = await add(piotr, 'AAAA2222').expect(404);
    const unknown = await add(piotr, 'ZZZZ9999').expect(404);
    expect(taken.body.error.code).toBe(unknown.body.error.code);
    expect(taken.body.error.message).toBe(unknown.body.error.message);
    expect(JSON.stringify(taken.body)).not.toContain('anna');
    expect(await wallet(anna)).toHaveLength(1);
  });

  it('gives it to exactly one of two accounts that add it at the same moment', async () => {
    for (let round = 0; round < 5; round++) {
      const v = await voucher(`RACE222${round + 2}`);
      const answers = await Promise.all([add(anna, v.code), add(piotr, v.code)]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 404]);
      expect(await linkedTo(v.id)).toBe(answers[0]!.status === 200 ? ANNA : PIOTR);
    }
  });

  it('asks for the salon only when several have the code, and does not take another salon', async () => {
    const other = await openSalon(await signUp(ctx, 'other@example.com'), 'Studio');
    const here = await voucher('AAAA2222');
    const there = await voucher('AAAA2222', { amountGrosze: 5_000, balanceGrosze: 5_000 }, other);
    const only = await voucher('BBBB2222');

    const { body } = await add(anna, 'AAAA2222').expect(200);
    expect(body.voucher).toBeNull();
    expect(body.chooseSalon.map((s: { locationId: string }) => s.locationId).sort()).toEqual(
      [salon.locationId, other.locationId].sort(),
    );
    expect(await wallet(anna)).toEqual([]);

    await add(anna, 'BBBB2222', other.locationId).expect(404);
    expect(await linkedTo(only.id)).toBeNull();

    const chosen = await add(anna, 'AAAA2222', other.locationId).expect(200);
    expect(chosen.body.voucher.id).toBe(there.id);
    expect(await linkedTo(here.id)).toBeNull();
  });

  it('allows ten tries an hour for an account, counted with "Sprawdź kartę podarunkową" of the address', async () => {
    for (let i = 0; i < 10; i++) await add(anna, 'ZZZZ9999').expect(404);
    expectError((await add(anna, 'ZZZZ9999').expect(429)).body, 'RATE_LIMITED');
    // The address has ten of its twenty left: the other account and the public check share them.
    const { slug } = await ctx.prisma.location.findUniqueOrThrow({
      where: { id: salon.locationId },
    });
    const check = () => ctx.http().get(`/v1/public/locations/${slug}/gift-vouchers/ZZZZ9999`);
    for (let i = 0; i < 5; i++) await add(piotr, 'ZZZZ9999').expect(404);
    for (let i = 0; i < 5; i++) await check().expect(404);
    expectError((await check().expect(429)).body, 'RATE_LIMITED');
    expectError((await add(piotr, 'ZZZZ9999').expect(429)).body, 'RATE_LIMITED');
  });

  it('needs a signed-in client', async () => {
    await ctx.http().get(WALLET).expect(401);
    await ctx.http().post(WALLET).send({ code: 'AAAA2222' }).expect(401);
  });
});

describe('what the client sees of a voucher', () => {
  it('names only the client’s own visits and never the salon’s words or people', async () => {
    const v = await voucher('AAAA2222');
    await add(anna, v.code).expect(200);
    await redeem(v.id, 1_000, (await visit(ANNA)).id).expect(200);
    await redeem(v.id, 2_000, (await visit(PIOTR)).id).expect(200);
    await redeem(v.id, 3_000).expect(200);
    const [mine] = await wallet(anna);
    expect(mine!.uses.map((u) => [u.amountGrosze, u.serviceName])).toEqual([
      [3_000, null],
      [2_000, null],
      [1_000, 'Strzyżenie'],
    ]);
    const text = JSON.stringify(mine);
    for (const secret of ['SECRET', 'piotr', 'Olga', 'Kasia']) expect(text).not.toContain(secret);
  });

  it('puts usable vouchers first and tells used, expired and cancelled ones', async () => {
    const today = localToday(Date.now(), 'Europe/Warsaw');
    const { id: personId } = await ctx.prisma.person.findUniqueOrThrow({ where: { email: ANNA } });
    await voucher('ACTIVE22', { personId, validUntil: new Date(today) });
    await voucher('USED2222', { personId, balanceGrosze: 0 });
    await voucher('EXPIRED2', { personId, validUntil: new Date(addDays(today, -1)) });
    await voucher('CANCEL22', { personId, cancelledAt: new Date() });
    expect((await wallet(anna)).map((v) => v.status)).toEqual([
      'active',
      'cancelled',
      'expired',
      'used',
    ]);
  });
});

describe('the client’s paid visit', () => {
  const details = async (auth: Auth, id: string) => {
    const { body } = await ctx.http().get(`/v1/client/appointments/${id}`).set(auth).expect(200);
    expect(registeredResponseSchema('ClientAppointment').safeParse(body).error).toBeUndefined();
    return body;
  };

  it('says what bonuses and my voucher paid and what came back', async () => {
    const program = await ctx.prisma.loyaltyProgram.create({
      data: { organizationId: salon.orgId, enabled: true },
    });
    const a = await visit(ANNA, { bookedInApp: true });
    const account = await ctx.prisma.loyaltyAccount.create({
      data: { programId: program.id, customerId: a.customerId!, balance: 5_000 },
    });
    const v = await voucher('AAAA2222');
    await redeem(v.id, 4_000, a.id).expect(200);
    expect(await details(anna, a.id)).not.toHaveProperty('payment');
    await paid(a.id, { version: a.version, paid: true, method: 'card', bonusGrosze: 2_000 }).expect(
      200,
    );
    const earned = await ctx.prisma.loyaltyTransaction.findFirstOrThrow({
      where: { accountId: account.id, type: 'earn' },
    });
    expect(earned.points).toBeGreaterThan(0);
    const payment = {
      bonusGrosze: 2_000,
      earnedBonusGrosze: earned.points,
      vouchers: [{ id: v.id, amountGrosze: 4_000, balanceGrosze: 26_000 }],
    };
    expect((await details(anna, a.id)).payment).toEqual(payment);

    // The same voucher in no account, or in another one: only what it paid, never what is left.
    const other = { ...payment, vouchers: [], otherVouchersGrosze: 4_000 };
    await ctx.prisma.giftVoucher.update({ where: { id: v.id }, data: { personId: null } });
    expect((await details(anna, a.id)).payment).toEqual(other);
    await add(piotr, v.code).expect(200);
    expect((await details(anna, a.id)).payment).toEqual(other);
  });

  it('forgets a refunded payment', async () => {
    const v = await voucher('AAAA2222');
    const a = await visit(ANNA);
    await checkout(a, v.code).expect(200);
    const after = await details(anna, a.id);
    expect(after.payment.vouchers).toEqual([
      { id: v.id, amountGrosze: 10_000, balanceGrosze: 20_000 },
    ]);
    const { version } = await ctx.prisma.appointment.findUniqueOrThrow({ where: { id: a.id } });
    await paid(a.id, { version, paid: false, reason: 'Pomyłka' }).expect(200);
    expect(await details(anna, a.id)).not.toHaveProperty('payment');
  });
});

it('gives the salon’s own bonus rules and what is missing', async () => {
  await visit(ANNA);
  const program = await ctx.prisma.loyaltyProgram.create({
    data: {
      organizationId: salon.orgId,
      enabled: true,
      cashbackPercent: 7,
      spendPercent: 40,
      minimumBalanceGrosze: 2_500,
    },
  });
  const { id: customerId } = await ctx.prisma.customer.findFirstOrThrow({ where: { email: ANNA } });
  const account = await ctx.prisma.loyaltyAccount.create({
    data: { programId: program.id, customerId, balance: 1_250 },
  });
  const card = async () => (await ctx.http().get('/v1/client/loyalty').set(anna)).body.items[0];
  expect(await card()).toMatchObject({
    balance: 12.5,
    spending: { percent: 40, minimumBalance: 25, missing: 12.5, partly: false },
    earning: { cashbackPercent: 7, cashbackVaries: false },
  });

  // Bonuses put aside for a booked visit are not there for the next one.
  await ctx.prisma.loyaltyAccount.update({
    where: { id: account.id },
    data: { balance: 3_000, reservedGrosze: 1_000 },
  });
  await ctx.prisma.loyaltyProgram.update({
    where: { id: program.id },
    data: {
      spendProducts: false,
      earnRules: { create: { serviceId: salon.serviceId, points: 10 } },
    },
  });
  expect(await card()).toMatchObject({
    balance: 20,
    spending: { missing: 5, partly: true },
    earning: { cashbackVaries: true },
  });

  await ctx.prisma.loyaltyProgram.update({ where: { id: program.id }, data: { enabled: false } });
  expect(await card()).toMatchObject({ enabled: false, spending: null });
});

describe('the client’s data', () => {
  it('is exported to the client and to the salon without other people’s visits', async () => {
    const v = await voucher('AAAA2222');
    const mine = await visit(ANNA);
    await redeem(v.id, 1_000, mine.id).expect(200);
    await redeem(v.id, 2_000, (await visit(PIOTR)).id).expect(200);
    const own = (await ctx.http().get('/v1/client/export').set(anna).expect(200)).body;
    expect(own.vouchers).toMatchObject([
      {
        code: 'AAAA2222',
        balanceGrosze: 27_000,
        payments: [
          { amountGrosze: 2_000, service: null },
          { amountGrosze: 1_000, service: 'Strzyżenie' },
        ],
      },
    ]);
    expect(JSON.stringify(own.vouchers)).not.toContain('SECRET');
    const salonCopy = (customerId: string) =>
      ctx
        .http()
        .get(`/v1/organizations/${salon.orgId}/customers/${customerId}/export`)
        .set(owner.auth)
        .expect(200);
    const { vouchers } = (await salonCopy(mine.customerId!)).body;
    expect(vouchers).toEqual([
      {
        place: expect.any(String),
        code: 'AAAA2222',
        amountGrosze: 30_000,
        balanceGrosze: 27_000,
        currency: 'PLN',
        validUntil: null,
        payments: [
          { at: expect.any(String), amountGrosze: 1_000 },
          { at: expect.any(String), amountGrosze: 2_000 },
        ],
      },
    ]);
  });

  it('erasing takes this company’s vouchers out of the account; the code stays valid', async () => {
    const other = await openSalon(await signUp(ctx, 'other@example.com'), 'Studio');
    const here = await voucher('AAAA2222');
    const there = await voucher('BBBB2222', {}, other);
    const piotrs = await voucher('CCCC2222');
    const a = await visit(ANNA);
    await redeem(here.id, 1_000, a.id).expect(200);
    await add(anna, there.code).expect(200);
    await add(piotr, piotrs.code).expect(200);
    const customer = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: a.customerId! } });
    await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/customers/${customer.id}/anonymize`)
      .set(owner.auth)
      .send({ version: customer.version })
      .expect(200);
    expect((await wallet(anna)).map((v) => v.code)).toEqual(['BBBB2222']);
    expect(await linkedTo(piotrs.id)).toBe(PIOTR);
    await redeem(here.id, 1_000).expect(200);
  });

  it('a deleted account lets go of the voucher and its balance stays', async () => {
    const v = await voucher('AAAA2222');
    await add(anna, v.code).expect(200);
    await ctx.prisma.person.delete({ where: { email: ANNA } });
    expect(await ctx.prisma.giftVoucher.findUnique({ where: { id: v.id } })).toMatchObject({
      personId: null,
      balanceGrosze: 30_000,
    });
  });
});
