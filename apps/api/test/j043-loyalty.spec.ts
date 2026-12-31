import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { at, CLIENT, dayAhead, setUpSalon, type Salon } from './audit-notif-helpers';
import { createTestApp, expectError, resetState, type TestContext } from './helpers';
import { clientLogin, type Auth } from './market-fixture';

let ctx: TestContext;
let salon: Salon;
let auth: Auth;
let loyalty: string;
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
  loyalty = '/v1/organizations/' + salon.orgId + '/loyalty';
});

// The same strict schemas generate the saved OpenAPI document (openapi.spec.ts).
async function check(
  method: 'get' | 'post' | 'put' | 'delete',
  url: string,
  schema: string | null,
  data?: object,
  status = 200,
) {
  const request = () => ctx.http()[method](url);
  const isPublic = url.startsWith('/v1/public/');
  if (!isPublic) {
    const denied = await request().expect(401);
    expectError(denied.body, 'UNAUTHORIZED');
  }
  const req = request();
  if (!isPublic) req.set(url.startsWith('/v1/client/') ? auth : salon.owner.auth);
  if (data) req.send(data);
  const res = await req.expect(status);
  if (schema) {
    const parsed = registeredResponseSchema(schema).safeParse(res.body);
    expect(parsed.error?.issues ?? [], method + ' ' + url).toEqual([]);
  } else expect(res.text).toBe('');
  return res.body;
}

const enable = () =>
  check('put', loyalty + '/program', 'LoyaltyProgram', {
    version: 0,
    enabled: true,
    cashbackPercent: 5,
    validityMonths: null,
  });
const tiers = (items: object[]) =>
  check('put', loyalty + '/tiers', 'LoyaltyTiers', {
    basis: 'visits',
    periodDays: 365,
    tiers: items,
  });
const silver = { name: 'Silver', threshold: 0, discountPercent: 10 };

it('returns defaults, saved settings and cleared lists, and rejects stale versions', async () => {
  const settings = [
    ['program', 'LoyaltyProgram'],
    ['tiers', 'LoyaltyTiers'],
    ['bonus-rules', 'LoyaltyBonusRules'],
    ['referral', 'ReferralSettings'],
  ] as const;
  async function read() {
    return Promise.all(
      settings.map(([path, schema]) => check('get', loyalty + '/' + path, schema)),
    );
  }
  const initial = await read();
  expect(initial[0]).toMatchObject({ version: 0, enabled: false });
  expect(await enable()).toMatchObject({ enabled: true, validityMonths: null });
  const stale = await ctx
    .http()
    .put(loyalty + '/program')
    .set(salon.owner.auth)
    .send({ version: 0, enabled: false })
    .expect(409);
  expectError(stale.body, 'VERSION_CONFLICT');
  const earn = salon.base + '/loyalty/earn-rules';
  const updated = await check('put', earn, 'LoyaltyProgram', {
    rules: [{ serviceId: salon.serviceId, points: 7 }],
  });
  expect(updated.earnRules).toMatchObject([{ serviceId: salon.serviceId, points: 7 }]);
  const levels = await tiers([silver]);
  const bonus = loyalty + '/bonus-rules';
  const rules = await check('put', bonus, 'LoyaltyBonusRules', {
    rules: [{ name: 'Double', staffIds: [salon.staffId], weekdays: [2], multiplier: 2 }],
  });
  const referral = loyalty + '/referral';
  const invite = {
    version: initial[3].version,
    enabled: true,
    friendPercent: 15,
    rewardGrosze: 2000,
  };
  const saved = await check('put', referral, 'ReferralSettings', invite);
  expect(await read()).toEqual([updated, levels, rules, saved]);
  expectError(
    (await ctx.http().put(referral).set(salon.owner.auth).send(invite).expect(409)).body,
    'VERSION_CONFLICT',
  );
  expect(await tiers([])).toMatchObject({ tiers: [] });
  expect(await check('put', bonus, 'LoyaltyBonusRules', { rules: [] })).toMatchObject({
    rules: [],
  });
  expect((await check('put', earn, 'LoyaltyProgram', { rules: [] })).earnRules).toEqual([]);
});

async function hold(hour: number) {
  const { serviceId, staffId, slug } = salon;
  return (
    await ctx
      .http()
      .post('/v1/public/locations/' + slug + '/holds')
      .send({ serviceId, staffId, start: at(dayAhead(4), hour) })
      .expect(201)
  ).body;
}
async function confirm({ holdId, holdToken }: { holdId: string; holdToken: string }) {
  await ctx
    .http()
    .post('/v1/client/holds/' + holdId + '/confirm')
    .set(auth)
    .send({ ...CLIENT, holdToken })
    .expect(200);
  return ctx.prisma.appointment.findUniqueOrThrow({ where: { id: holdId } });
}

it('keeps customer contacts and internal adjustment notes out of client cards and promo quotes', async () => {
  const cards = () => check('get', '/v1/client/loyalty', 'ClientLoyalty');
  expect(await cards()).toMatchObject({ items: [] });
  const promos = salon.base + '/promo-codes';
  expect(await check('get', promos, 'PromoCodeList')).toEqual([]);
  const terms = {
    code: 'START',
    percent: 20,
    amountGrosze: null,
    serviceIds: [],
    validUntil: null,
  };
  const [promo] = await check('post', promos, 'PromoCodeList', terms, 201);
  const path = promos + '/' + promo.id;
  const [edited] = await check('put', path, 'PromoCodeList', {
    ...terms,
    version: promo.version,
    serviceIds: [salon.serviceId],
    maxUses: 3,
  });
  expect(await check('get', promos, 'PromoCodeList')).toEqual([edited]);
  const first = await hold(10);
  const available = ({ holdId, holdToken }: typeof first) =>
    check('post', '/v1/client/holds/' + holdId + '/bonus', 'VisitBonus', { holdToken });
  expect(await available(first)).toEqual({ availableGrosze: 0 });
  await enable();
  await check('put', loyalty + '/referral', 'ReferralSettings', {
    version: 0,
    enabled: true,
    friendPercent: 15,
    rewardGrosze: 2000,
  });
  const visit = await confirm(first);
  const account = loyalty + '/accounts/' + visit.customerId;
  expect(await check('get', account, 'LoyaltyAccount')).toMatchObject({
    transactions: [],
    coupons: [],
    tier: null,
  });
  expect(await check('get', loyalty + '/transactions', 'LoyaltyTransactionList')).toEqual([]);
  const reason = 'Salon correction 043';
  const adjusted = await check(
    'post',
    account + '/adjustments',
    'LoyaltyAccount',
    { points: 20.25, reason },
    201,
  );
  expect(adjusted.customer).toEqual({ id: visit.customerId, name: CLIENT.name });
  expect(await check('get', account, 'LoyaltyAccount')).toEqual(adjusted);
  expect(await check('get', loyalty + '/transactions', 'LoyaltyTransactionList')).toEqual(
    adjusted.transactions,
  );
  const card = await cards();
  expect(card.items[0].referral).toMatchObject({ code: expect.any(String), friends: [] });
  for (const value of [CLIENT.email, CLIENT.phone, reason])
    expect(JSON.stringify(card)).not.toContain(value);
  const second = await hold(12);
  expect((await available(second)).availableGrosze).toBeGreaterThan(0);
  const body = { holdToken: second.holdToken, code: terms.code };
  const quote = '/holds/' + second.holdId + '/promo-code';
  const publicQuote = await check('post', '/v1/public' + quote, 'PromoQuote', body);
  expect(await check('post', '/v1/client' + quote, 'PromoQuote', body)).toEqual(publicQuote);
  const url = '/v1/client/appointments/' + visit.id;
  for (const amountGrosze of [500, 0])
    await check('put', url + '/bonus', 'ClientAppointment', { amountGrosze });
  await check('put', url + '/promo-code', 'ClientAppointment', { code: terms.code });
  await check('put', path + '/stop', 'PromoCodeList', { version: edited.version });
  const invalid = await ctx
    .http()
    .post('/v1/public' + quote)
    .send({ holdToken: second.holdToken, code: '' })
    .expect(400);
  expectError(invalid.body, 'VALIDATION_ERROR');
});

it('checks rewards, coupon and tier discounts from both sides of the visit', async () => {
  await enable();
  const visit = await confirm(await hold(11));
  const account = loyalty + '/accounts/' + visit.customerId;
  const rewards = loyalty + '/rewards';
  expect(await check('get', rewards, 'LoyaltyRewardList')).toEqual([]);
  const terms = { name: 'Silver offer', kind: 'discount_percent', discountPercent: 10, cost: 5 };
  const reward = await check('post', rewards, 'LoyaltyReward', terms, 201);
  const item = rewards + '/' + reward.id;
  const edited = await check('put', item, 'LoyaltyReward', {
    ...terms,
    version: reward.version,
    couponValidityDays: 30,
  });
  expect(await check('get', rewards, 'LoyaltyRewardList')).toEqual([edited]);
  const redeem = account + '/redemptions';
  const insufficient = await ctx
    .http()
    .post(redeem)
    .set(salon.owner.auth)
    .send({ rewardId: reward.id })
    .expect(409);
  expectError(insufficient.body, 'LOYALTY_NOT_ENOUGH');
  const staffVisit = salon.base + '/appointments/' + visit.id;
  const clientVisit = '/v1/client/appointments/' + visit.id;
  for (const base of [staffVisit, clientVisit])
    await check('get', base + '/coupons', 'VisitCoupons');
  await tiers([silver]);
  await check(
    'post',
    account + '/adjustments',
    'LoyaltyAccount',
    { points: 50, reason: 'Opening balance' },
    201,
  );
  const coupon = await check('post', redeem, 'LoyaltyCoupon', { rewardId: reward.id }, 201);
  const couponId = coupon.id;
  for (const base of [staffVisit, clientVisit])
    await check('get', base + '/coupons', 'VisitCoupons');
  const tier = staffVisit + '/tier-discount';
  const applied = await check('post', tier, 'AppointmentDetail', { version: visit.version });
  expect(applied.tierDiscount).toMatchObject({ name: silver.name });
  const removed = await check('post', tier + '/remove', 'AppointmentDetail', {
    version: applied.version,
  });
  expect(removed.tierDiscount).toBeNull();
  const used = await check('post', staffVisit + '/coupons', 'AppointmentDetail', {
    version: removed.version,
    couponId,
  });
  await check('post', staffVisit + '/coupons/' + couponId + '/remove', 'AppointmentDetail', {
    version: used.version,
  });
  await check('post', clientVisit + '/coupons', 'ClientAppointment', { couponId });
  await check('post', clientVisit + '/coupons/' + couponId + '/remove', 'ClientAppointment');
  const current = await check('get', account, 'LoyaltyAccount');
  const cancelled = await check(
    'post',
    loyalty + '/coupons/' + couponId + '/cancel',
    'LoyaltyCoupon',
    { version: current.coupons[0].version },
  );
  expect(cancelled.cancelledAt).toEqual(expect.any(String));
  await check('delete', item, null, undefined, 204);
  expect(await check('get', rewards, 'LoyaltyRewardList')).toEqual([]);
});
