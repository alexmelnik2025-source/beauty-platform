import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { at, CLIENT, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
import { clientLogin, type Auth } from './market-fixture';

let ctx: TestContext;
let salon: Salon;
let auth: Auth;
let id: string;
let accountId: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  auth = await clientLogin(ctx, CLIENT.email);
  const { slug, serviceId, staffId, orgId } = salon;
  const hold = await ctx
    .http()
    .post(`/v1/public/locations/${slug}/holds`)
    .send({ serviceId, staffId, start: at(dayAhead(3), 10) })
    .expect(201);
  id = hold.body.holdId;
  await ctx
    .http()
    .post(`/v1/client/holds/${id}/confirm`)
    .set(auth)
    .send({ ...CLIENT, holdToken: hold.body.holdToken })
    .expect(200);
  const { customerId } = await visit();
  const program = await ctx.prisma.loyaltyProgram.create({
    data: { organizationId: orgId, enabled: true, cashbackPercent: 5 },
  });
  const account = await ctx.prisma.loyaltyAccount.create({
    data: {
      programId: program.id,
      customerId: customerId!,
      balance: 5000,
      transactions: {
        create: { type: 'adjust', points: 5000, balanceAfter: 5000, dedupeKey: 'seed' },
      },
    },
  });
  accountId = account.id;
});

const visit = () => ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
const balance = () => ctx.prisma.loyaltyAccount.findUniqueOrThrow({ where: { id: accountId } });
const reserve = (amountGrosze: number) =>
  ctx.http().put(`/v1/client/appointments/${id}/bonus`).set(auth).send({ amountGrosze });

async function complete(version: number) {
  const endAt = new Date(Date.now() - 60_000);
  await ctx.prisma.appointment.update({
    where: { id },
    data: { startAt: new Date(endAt.getTime() - 30 * 60_000), endAt, blockedUntil: endAt },
  });
  return ctx
    .http()
    .post(`${salon.base}/appointments/${id}/status`)
    .set(salon.owner.auth)
    .send({ version, status: 'completed' })
    .expect(200);
}

it('the salon can complete an open visit after a client retries a bonus reservation', async () => {
  await reserve(1200).expect(200);
  const opened = await ctx
    .http()
    .get(`${salon.base}/appointments/${id}`)
    .set(salon.owner.auth)
    .expect(200);
  await reserve(1200).expect(200);
  expect(await balance()).toMatchObject({ balance: 5000, reservedGrosze: 1200 });
  await complete(opened.body.version);
  expect(await balance()).toMatchObject({ balance: 3800, reservedGrosze: 0 });
  await reserve(0).expect(409);
});

it('concurrent requests reserve and release the same bonuses only once', async () => {
  const { version } = await visit();
  await Promise.all([reserve(1200).expect(200), reserve(1200).expect(200)]);
  expect(await visit()).toMatchObject({ version: version + 1, reservedBonusGrosze: 1200 });
  expect(await balance()).toMatchObject({ balance: 5000, reservedGrosze: 1200 });
  await Promise.all([reserve(0).expect(200), reserve(0).expect(200)]);
  expect(await visit()).toMatchObject({ version: version + 2, reservedBonusGrosze: 0 });
  expect(await balance()).toMatchObject({ balance: 5000, reservedGrosze: 0 });
});

it.each(['sequential', 'concurrent'])(
  '%s retries use one promo, debit once and earn once',
  async (mode) => {
    const promo = await ctx.prisma.promoCode.create({
      data: {
        locationId: salon.locationId,
        code: 'WINTER',
        percent: 25,
        serviceIds: [],
        maxUses: 1,
      },
    });
    const apply = () =>
      ctx
        .http()
        .put(`/v1/client/appointments/${id}/promo-code`)
        .set(auth)
        .send({ code: promo.code });
    const { version } = await visit();
    const replies =
      mode === 'concurrent'
        ? await Promise.all([apply(), apply()])
        : [await apply(), await apply()];
    expect(replies.some((r) => r.status === 200)).toBe(true);
    for (const reply of replies) {
      if (mode === 'concurrent' && reply.status === 409)
        expectError(reply.body, 'VERSION_CONFLICT');
      else expect(reply.status).toBe(200);
    }
    expect(await visit()).toMatchObject({
      promoCodeId: promo.id,
      discountGrosze: 2000,
      version: version + 1,
    });
    const came = await complete(version + 1);
    const pay = () =>
      ctx
        .http()
        .post(`${salon.base}/appointments/${id}/payment`)
        .set(salon.owner.auth)
        .send({ version: came.body.version, paid: true, method: 'cash', bonusGrosze: 1000 });
    const payments =
      mode === 'concurrent' ? await Promise.all([pay(), pay()]) : [await pay(), await pay()];
    expect(payments.map((r) => r.status).sort()).toEqual([200, 409]);
    expectError(payments.find((r) => r.status === 409)!.body, 'VERSION_CONFLICT');
    // 8000 - 2000 promo - 1000 bonuses = 5000 paid, earning 250.
    expect(
      await ctx.prisma.loyaltyTransaction.findMany({
        where: { appointmentId: id },
        select: { type: true, points: true, balanceAfter: true },
        orderBy: { balanceAfter: 'asc' },
      }),
    ).toEqual([
      { type: 'redeem', points: -1000, balanceAfter: 4000 },
      { type: 'earn', points: 250, balanceAfter: 4250 },
    ]);
    expect(await balance()).toMatchObject({
      balance: 4250,
      lifetimeEarned: 250,
      reservedGrosze: 0,
    });
    const list = await ctx
      .http()
      .get(salon.base + '/promo-codes')
      .set(salon.owner.auth)
      .expect(200);
    expect(list.body).toMatchObject([{ id: promo.id, uses: 1 }]);
  },
);

it('rejects another salon’s promo and payment without touching the visit or bonuses', async () => {
  const other = await signUp(ctx, 'other@example.com');
  const { orgId, locationId } = await createOrgWithLocation(ctx, other, 'Other');
  await ctx.prisma.promoCode.create({
    data: { locationId, code: 'OTHER', percent: 25, serviceIds: [] },
  });
  const before = await visit();
  const stranger = await clientLogin(ctx, 'stranger@example.com');
  await ctx
    .http()
    .put(`/v1/client/appointments/${id}/bonus`)
    .set(stranger)
    .send({ amountGrosze: 0 })
    .expect(404);
  const denied = await ctx
    .http()
    .put(`/v1/client/appointments/${id}/promo-code`)
    .set(auth)
    .send({ code: 'OTHER' })
    .expect(409);
  expectError(denied.body, 'PROMO_NOT_FOUND');
  expect(await visit()).toEqual(before);
  const came = await complete(before.version);
  const unpaid = await visit();
  await ctx
    .http()
    .post(`/v1/organizations/${orgId}/locations/${locationId}/appointments/${id}/payment`)
    .set(other.auth)
    .send({ version: came.body.version, paid: true, bonusGrosze: 1000 })
    .expect(404);
  expect(await visit()).toEqual(unpaid);
  expect(await balance()).toMatchObject({ balance: 5000, reservedGrosze: 0, lifetimeEarned: 0 });
  expect(await ctx.prisma.loyaltyTransaction.count({ where: { appointmentId: id } })).toBe(0);
});
