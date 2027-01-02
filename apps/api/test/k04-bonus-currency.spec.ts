import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it, onTestFinished } from 'vitest';
import { OutboxService, POINTS_EXPIRING } from '../src/booking/outbox.service';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { publishMarket } from './country-fixture';
import {
  createTestApp,
  LEGAL_TEXTS,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/**
 * Owner 01.01.2027: bonuses are in the currency of the salon. A client who goes to a salon in
 * Lithuania and to one in Poland has two balances, one in euro and one in zloty, never added up
 * or converted, also when both salons are branches of one company.
 */

type Auth = { Authorization: string };
interface Place {
  owner: SignedInUser;
  orgId: string;
  locationId: string;
  base: string;
  slug: string;
  serviceId: string;
  staffId: string;
}
const LT = { country: 'LT', currency: 'EUR' };
const PL = { country: 'PL', currency: 'PLN' };
const ANNA = { name: 'Anna', phone: '+48600100201', email: 'anna.k04@example.invalid' };
const MARTA = { name: 'Marta', phone: '+48600100202', email: 'marta.k04@example.invalid' };
const today = localToday(Date.now(), 'Europe/Warsaw');
const day = addDays(today, 3);

let ctx: TestContext;
let lt: Place;
let pl: Place;
let hour: number;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  await publishMarket(ctx, 'LT', 'EUR', 'Europe/Vilnius');
  await publishMarket(ctx, 'LV', 'EUR', 'Europe/Riga');
  // Runs before the countries above are taken away: nothing may point at them.
  onTestFinished(() => resetState(ctx));
  hour = 7;
});

const call = (
  method: 'get' | 'post' | 'put' | 'patch',
  url: string,
  auth: Auth | undefined,
  data?: object,
) => {
  ctx.app.get(RateLimiterService).reset();
  const request = ctx.http()[method](url);
  if (auth) request.set(auth);
  return data ? request.send(data) : request;
};

async function branch(owner: SignedInUser, orgId: string, name: string, market: object) {
  const made = await call('post', `/v1/organizations/${orgId}/locations`, owner.auth, {
    ...LOCATION,
    name,
    timezone: 'Europe/Warsaw',
    ...market,
  }).expect(201);
  const base = `/v1/organizations/${orgId}/locations/${made.body.id}`;
  const service = await call('post', `${base}/services`, owner.auth, {
    name: 'Kirpimas',
    durationMinutes: 30,
    priceGrosze: 12000,
  }).expect(201);
  const staff = await call('post', `${base}/staff`, owner.auth, {
    displayName: 'Jonas',
    serviceIds: [service.body.id],
  }).expect(201);
  await call('put', `${base}/staff/${staff.body.id}/working-hours`, owner.auth, {
    days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      intervals: [{ start: '07:00', end: '22:00' }],
    })),
  }).expect(200);
  await call('patch', base, owner.auth, {
    version: made.body.version,
    onlineBookingEnabled: true,
    ...LEGAL_TEXTS,
  }).expect(200);
  return {
    owner,
    orgId,
    base,
    locationId: made.body.id,
    slug: made.body.slug,
    serviceId: service.body.id,
    staffId: staff.body.id,
  } as Place;
}

/** A company with one branch; bonuses: 10% back, from a balance of 20, up to 30% of a visit. */
async function company(name: string, market: typeof LT): Promise<Place> {
  const owner = await signUp(ctx, `${name.toLowerCase()}@example.com`);
  const org = await call('post', '/v1/organizations', owner.auth, {
    name,
    country: market.country,
  }).expect(201);
  const place = await branch(owner, org.body.id, name, market);
  await call('put', `/v1/organizations/${place.orgId}/loyalty/program`, owner.auth, {
    version: 0,
    enabled: true,
    cashbackPercent: 10,
    spendPercent: 30,
    minimumBalanceGrosze: 2000,
  }).expect(200);
  await call('put', `/v1/organizations/${place.orgId}/loyalty/referral`, owner.auth, {
    version: 0,
    enabled: true,
    friendPercent: 15,
    rewardGrosze: 2000,
  }).expect(200);
  return place;
}

async function signIn(email: string): Promise<Auth> {
  await call('post', '/v1/client/auth/code', undefined, { email }).expect(202);
  const code = ctx.mail.lastTo(email)!.text.match(/\b\d{6}\b/)![0];
  const res = await call('post', '/v1/client/auth/verify', undefined, {
    email,
    code,
    clientType: 'mobile',
  }).expect(200);
  return { Authorization: `Bearer ${res.body.token}` };
}

async function book(place: Place, who: typeof ANNA, auth: Auth, promo?: string) {
  const hold = await call('post', `/v1/public/locations/${place.slug}/holds`, undefined, {
    serviceId: place.serviceId,
    staffId: place.staffId,
    start: new Date(zonedToInstant(day, hour++ * 60, 'Europe/Warsaw')).toISOString(),
  }).expect(201);
  const { holdId, holdToken } = hold.body;
  const bonus = await call('post', `/v1/client/holds/${holdId}/bonus`, auth, { holdToken });
  const res = await call('post', `/v1/client/holds/${holdId}/confirm`, auth, {
    holdToken,
    name: who.name,
    phone: who.phone,
    locale: 'pl',
    acceptTerms: true,
    ...(promo ? { promoCode: { code: promo } } : {}),
  });
  return { id: holdId as string, res, available: bonus.body.availableGrosze as number };
}

const row = (id: string) => ctx.prisma.appointment.findUniqueOrThrow({ where: { id } });
async function pay(place: Place, id: string, data: object = { paid: true, method: 'cash' }) {
  const visit = await row(id);
  if (visit.status !== 'completed') {
    const startAt = new Date(Date.now() - 60 * 60_000);
    const endAt = new Date(+startAt + 30 * 60_000);
    await ctx.prisma.appointment.update({
      where: { id },
      data: { startAt, endAt, blockedUntil: endAt, status: 'completed' },
    });
  }
  return call('post', `${place.base}/appointments/${id}/payment`, place.owner.auth, {
    version: visit.version,
    ...data,
  });
}
async function paidVisit(place: Place, who: typeof ANNA, auth: Auth, promo?: string) {
  const { id, res } = await book(place, who, auth, promo);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  await (
    await pay(place, id)
  ).status;
  expect((await row(id)).paidAt).not.toBeNull();
  return id;
}
const cards = async (auth: Auth) => (await call('get', '/v1/client/loyalty', auth)).body.items;
const card = async (auth: Auth, place: Place) =>
  (await cards(auth)).find(
    (c: { organization: { id: string } }) => c.organization.id === place.orgId,
  );
const discounts = async (place: Place, id: string) =>
  (await call('get', `${place.base}/appointments/${id}/coupons`, place.owner.auth).expect(200))
    .body;
const money = (text: string) => text.replace(/\s/g, ' ');

it('one client, a salon in Lithuania and one in Poland: two balances, each in its own money', async () => {
  lt = await company('Vilnius', LT);
  pl = await company('Warszawa', PL);
  const anna = await signIn(ANNA.email);

  // The same round in both, except that Anna comes to Vilnius once more.
  for (const [place, currency, visits] of [
    [lt, 'EUR', 3],
    [pl, 'PLN', 2],
  ] as const) {
    const first = await book(place, ANNA, anna);
    expect(first.available).toBe(0);
    await pay(place, first.id);
    expect(await card(anna, place)).toMatchObject({
      currency,
      balance: 12,
      spending: { minimumBalance: 20, missing: 8 },
    });
    // 12 are not enough yet: at least 20 must be collected.
    const second = await book(place, ANNA, anna);
    expect(second.available).toBe(0);
    await pay(place, second.id);
    for (let i = 2; i < visits; i++) await paidVisit(place, ANNA, anna);
    expect(await card(anna, place)).toMatchObject({ currency, balance: 12 * visits });
  }
  expect(
    (await cards(anna)).map((c: { balance: number; currency: string }) => [c.balance, c.currency]),
  ).toEqual(
    expect.arrayContaining([
      [36, 'EUR'],
      [24, 'PLN'],
    ]),
  );

  const data = await call('get', '/v1/client/export', anna).expect(200);
  expect(
    data.body.salons.map((s: { loyalty: { currency: string; balance: number }[] }) =>
      s.loyalty.map((l) => [l.balance, l.currency]),
    ),
  ).toEqual(expect.arrayContaining([[[36, 'EUR']], [[24, 'PLN']]]));

  for (const [place, currency, balance] of [
    [lt, 'EUR', 36],
    [pl, 'PLN', 24],
  ] as const) {
    const other = place === lt ? pl : lt;
    const untouched = await card(anna, other);
    // At most 30% of 120 and only what this salon owes her.
    const { id, available } = await book(place, ANNA, anna);
    expect(available).toBe(Math.min(36, balance) * 100);
    const kept = await call('put', `/v1/client/appointments/${id}/bonus`, anna, {
      amountGrosze: available,
    }).expect(200);
    expect(kept.body).toMatchObject({ currency, reservedBonusGrosze: available });
    await call('put', `/v1/client/appointments/${id}/bonus`, anna, { amountGrosze: 0 }).expect(200);

    const paid = await pay(place, id, { paid: true, method: 'cash', bonusGrosze: 2000 });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    // 10% of the 100 paid in money.
    expect(await card(anna, place)).toMatchObject({ balance: balance - 20 + 10 });
    const report = await call(
      'get',
      `${place.base}/reports?from=${addDays(today, -5)}&to=${today}`,
      place.owner.auth,
    ).expect(200);
    expect(report.body.bonusPayment).toMatchObject({ paid: 1, serviceGrosze: 2000 });
    // The visits began an hour ago (see paidVisit): just after midnight that is yesterday's till.
    const { startAt, location } = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id },
      select: { startAt: true, location: { select: { timezone: true } } },
    });
    const tillDay = localToday(+startAt, location.timezone);
    const till = await call(
      'get',
      `${place.base}/reports/till-close?date=${tillDay}`,
      place.owner.auth,
    ).expect(200);
    // Every visit of the day in cash, less the bonuses.
    expect(till.body.expectedCashGrosze).toBe((balance / 12 + 1) * 12000 - 2000);

    await pay(place, id, { paid: false });
    expect((await row(id)).paidAt).toBeNull();
    expect(await card(anna, place)).toMatchObject({ currency, balance });
    expect(await card(anna, other)).toEqual(untouched);

    // The salon sees the same money.
    const customerId = (await row(id)).customerId;
    const loyalty = `/v1/organizations/${place.orgId}/loyalty`;
    const account = await call('get', `${loyalty}/accounts/${customerId}`, place.owner.auth);
    expect(account.body).toMatchObject({ currency, balance });
    const program = await call('get', `${loyalty}/program`, place.owner.auth);
    expect(program.body.currency).toBe(currency);
  }
});

it('a friend’s code, the push, the receipt and the warning name the money of that salon', async () => {
  lt = await company('Vilnius', LT);
  pl = await company('Warszawa', PL);
  const anna = await signIn(ANNA.email);
  const marta = await signIn(MARTA.email);
  await call('post', '/v1/client/push-devices', anna, {
    token: 'ExponentPushToken[k04annaphone]',
    platform: 'ios',
    locale: 'pl',
  }).expect((res) => expect(res.status).toBeLessThan(300));
  for (const [place, name, sum, total] of [
    [lt, 'Vilnius', '20,00 €', '32,00 €'],
    [pl, 'Warszawa', '20,00 zł', '32,00 zł'],
  ] as const) {
    const own = await paidVisit(place, ANNA, anna);
    const { referral, currency } = await card(anna, place);
    expect(referral.rewardGrosze).toBe(2000);
    // A promo code of the salon itself works in its money as well.
    await call('post', `${place.base}/promo-codes`, place.owner.auth, {
      code: 'MINUS10',
      percent: null,
      amountGrosze: 1000,
      serviceIds: [],
      validUntil: null,
    }).expect(201);
    const promo = await book(place, ANNA, anna, 'MINUS10');
    expect(promo.res.body.appointment).toMatchObject({ currency, discountGrosze: 1000 });

    const friend = await paidVisit(place, MARTA, marta, referral.code);
    expect(await row(friend)).toMatchObject({ discountGrosze: 1800, referralRewardGrosze: 2000 });
    expect((await card(anna, place)).balance).toBe(32);
    expect((await card(marta, place)).balance).toBe(10.2);
    const settings = await call(
      'get',
      `/v1/organizations/${place.orgId}/loyalty/referral`,
      place.owner.auth,
    );
    expect(settings.body).toMatchObject({ currency, friendsCame: 1, bonusesGivenGrosze: 2000 });

    // The e-mails: what was earned, and what expires soon.
    const account = await ctx.prisma.loyaltyAccount.findFirstOrThrow({
      where: { program: { organizationId: place.orgId }, customer: { email: ANNA.email } },
    });
    const { expiresAt } = await ctx.prisma.loyaltyTransaction.findFirstOrThrow({
      where: { accountId: account.id, type: 'earn' },
      orderBy: { expiresAt: 'asc' },
    });
    await ctx.prisma.notificationOutbox.create({
      data: {
        type: POINTS_EXPIRING,
        dedupeKey: `${POINTS_EXPIRING}:${account.id}:k04`,
        payload: { accountId: account.id, expiresAt: expiresAt!.toISOString() },
      },
    });
    await ctx.prisma.consentRecord.create({
      data: { customerId: account.customerId, type: 'marketing', granted: true, version: 'k04' },
    });
    await ctx.prisma.reviewSettings.create({
      data: { locationId: place.locationId, enabled: true, requestHours: 1 },
    });
    await ctx.prisma.appointment.update({
      where: { id: own },
      data: {
        startAt: new Date(Date.now() - 5 * 3_600_000),
        endAt: new Date(Date.now() - 4 * 3_600_000),
      },
    });
    await ctx.prisma.notificationOutbox.create({
      data: {
        type: 'review_request',
        dedupeKey: `review:${own}:k04`,
        payload: { appointmentId: own },
      },
    });
    ctx.mail.clear();
    ctx.clientPush.clear();
    await ctx.app.get(OutboxService).drain();
    const texts = ctx.mail.sent.filter((m) => m.to === ANNA.email).map((m) => money(m.text));
    expect(
      texts.some((t) => t.includes(`(razem: ${total})`)),
      texts.join('\n---\n'),
    ).toBe(true);
    expect(
      texts.some((t) => t.includes(total) && !t.includes('razem')),
      texts.join('\n'),
    ).toBe(true);
    const foreign = place === lt ? 'zł' : '€';
    expect(texts.join('\n')).not.toContain(foreign);
    const pushes = ctx.clientPush.sent.map((p) => money(JSON.stringify(p)));
    expect(pushes.filter((p) => p.includes(name) && p.includes(`+${sum}`))).toHaveLength(1);
    expect(pushes.join('\n')).not.toContain(foreign);
  }
});

/** One owner: a Polish branch and a Lithuanian one, with the same program. */
async function twoBranches() {
  pl = await company('Warszawa', PL);
  lt = await branch(pl.owner, pl.orgId, 'Vilnius', LT);
}
const balances = async (auth: Auth) =>
  Object.fromEntries(
    (await card(auth, pl)).accounts.map((a: { currency: string; balance: number }) => [
      a.currency,
      a.balance,
    ]),
  );
const change = async (place: Place, data: object) =>
  call('patch', place.base, place.owner.auth, {
    version: (await ctx.prisma.location.findUniqueOrThrow({ where: { id: place.locationId } }))
      .version,
    ...data,
  });
/** Salons could change the currency at any time before 01.01.2027; their old payments remain. */
const changedEarlier = (place: Place, data: { country: string; currency: string }) =>
  ctx.prisma.location.update({ where: { id: place.locationId }, data });
const accounts = () =>
  ctx.prisma.loyaltyAccount.findMany({
    orderBy: { currency: 'asc' },
    select: { currency: true, balance: true, reservedGrosze: true },
  });

it('one company in both countries: the whole round in euro there and in zloty here', async () => {
  await twoBranches();
  const [anna, marta] = [await signIn(ANNA.email), await signIn(MARTA.email)];
  // Before the first bonus the card speaks the money of the branch Anna goes to.
  const first = await book(lt, ANNA, anna);
  expect(await card(anna, pl)).toMatchObject({ currency: 'EUR', balance: 0 });
  await pay(lt, first.id);
  expect(await balances(anna)).toEqual({ EUR: 12 });
  await paidVisit(pl, ANNA, anna);
  // 12 zł + 12 € are not 24 of anything: neither has reached the minimum of 20.
  expect(await balances(anna)).toEqual({ PLN: 12, EUR: 12 });
  expect((await book(pl, ANNA, anna)).available).toBe(0);
  expect((await book(lt, ANNA, anna)).available).toBe(0);
  await paidVisit(lt, ANNA, anna);
  expect((await book(pl, ANNA, anna)).available).toBe(0);
  await paidVisit(pl, ANNA, anna);
  await paidVisit(pl, ANNA, anna);
  // An app without `accounts` reads the zloty ones.
  expect(await card(anna, pl)).toMatchObject({
    currency: 'PLN',
    balance: 36,
    lifetimeEarned: 36,
    accounts: [
      { currency: 'PLN', balance: 36, missing: 0 },
      { currency: 'EUR', balance: 24, missing: 0 },
    ],
  });
  expect((await card(anna, pl)).history).toHaveLength(3);

  for (const [place, mine, other] of [
    [lt, 'EUR', 'PLN'],
    [pl, 'PLN', 'EUR'],
  ] as const) {
    const before = await balances(anna);
    const { id, available } = await book(place, ANNA, anna);
    expect(available).toBe(before[mine]! * 100);
    await call('put', `/v1/client/appointments/${id}/bonus`, anna, {
      amountGrosze: available,
    }).expect(200);
    expect(await balances(anna)).toEqual({ ...before, [mine]: 0 });
    await call('put', `/v1/client/appointments/${id}/bonus`, anna, { amountGrosze: 0 }).expect(200);
    expect(await balances(anna)).toEqual(before);

    expect((await pay(place, id, { paid: true, method: 'cash', bonusGrosze: 2000 })).status).toBe(
      200,
    );
    expect(await balances(anna)).toEqual({ ...before, [mine]: before[mine]! - 20 + 10 });
    await pay(place, id, { paid: false });
    expect(await balances(anna)).toEqual(before);

    // The friend's branch decides the currency of the reward.
    const { code, currencies } = (await card(anna, pl)).referral;
    expect(currencies).toEqual(['PLN', 'EUR']);
    const friend =
      place === lt
        ? MARTA
        : { ...MARTA, name: 'Ola', phone: '+48600100203', email: 'ola.k04@example.invalid' };
    const auth = place === lt ? marta : await signIn(friend.email);
    const visit = await paidVisit(place, friend, auth, code);
    expect(await balances(anna)).toEqual({ ...before, [mine]: before[mine]! + 20 });
    expect((await card(anna, pl)).referral.friends[0]).toMatchObject({
      currency: mine,
      rewardGrosze: 2000,
      status: 'rewarded',
    });
    await pay(place, visit, { paid: false });
    expect(await balances(anna)).toEqual(before);
    await pay(place, visit);
    expect((await balances(anna))[other]).toBe(before[other]);
  }
  const settings = await call(
    'get',
    `/v1/organizations/${pl.orgId}/loyalty/referral`,
    pl.owner.auth,
  );
  expect(settings.body).toMatchObject({
    currency: 'PLN',
    currencies: ['PLN', 'EUR'],
    friendsCame: 2,
    bonusesGivenGrosze: 2000,
    bonusesGiven: [
      { currency: 'PLN', amountGrosze: 2000 },
      { currency: 'EUR', amountGrosze: 2000 },
    ],
  });
});

it('the salon sees, corrects and exchanges the balance of the branch it works in', async () => {
  await twoBranches();
  const anna = await signIn(ANNA.email);
  const { customerId } = await row(await paidVisit(lt, ANNA, anna));
  const loyalty = `/v1/organizations/${pl.orgId}/loyalty`;
  const get = async () =>
    (await call('get', `${loyalty}/accounts/${customerId}`, pl.owner.auth).expect(200)).body;
  // No zloty account yet: an older app shows and corrects the only one there is.
  expect(await get()).toMatchObject({ currency: 'EUR', balance: 12 });
  const correct = (data: object) =>
    call('post', `${loyalty}/accounts/${customerId}/adjustments`, pl.owner.auth, {
      reason: 'Korekta',
      ...data,
    });
  expect((await correct({ points: 1 })).body).toMatchObject({ currency: 'EUR', balance: 13 });
  const both = (await correct({ points: 5, currency: 'PLN' }).expect(201)).body;
  expect(both).toMatchObject({
    currency: 'PLN',
    balance: 5,
    accounts: [
      { currency: 'PLN', balance: 5, transactions: [{ currency: 'PLN', points: 5 }] },
      { currency: 'EUR', balance: 13 },
    ],
  });
  // 13 € do not cover a debit of 6 zł, and no branch works in crowns.
  expect((await correct({ points: -6, currency: 'PLN' })).status).toBe(409);
  expect((await correct({ points: 1, currency: 'CZK' })).status).toBe(400);
  const reward = await call('post', `${loyalty}/rewards`, pl.owner.auth, {
    name: 'Prezent',
    kind: 'discount_percent',
    discountPercent: 10,
    freeServiceId: null,
    cost: 10,
    serviceIds: [],
    couponValidityDays: null,
    sortOrder: 0,
  }).expect(201);
  const exchange = (currency: string) =>
    call('post', `${loyalty}/accounts/${customerId}/redemptions`, pl.owner.auth, {
      rewardId: reward.body.id,
      currency,
    });
  expect((await exchange('PLN')).status).toBe(409);
  const coupon = await exchange('EUR').expect(201);
  expect(await balances(anna)).toEqual({ PLN: 5, EUR: 3 });
  // The coupon is on both apps' lists whichever account paid for it, and its price goes back there.
  expect((await get()).coupons).toHaveLength(1);
  expect((await card(anna, pl)).coupons).toHaveLength(1);
  await call('post', `${loyalty}/coupons/${coupon.body.id}/cancel`, pl.owner.auth, {
    version: coupon.body.version,
  });
  expect(await balances(anna)).toEqual({ PLN: 5, EUR: 13 });

  const list = (query: string) =>
    call('get', `${loyalty}/transactions?limit=50${query}`, pl.owner.auth).expect(200);
  const old = (await list('')).body as { currency: string }[];
  expect(new Set(old.map((e) => e.currency))).toEqual(new Set(['PLN']));
  const all = (await list('&currencies=all')).body as { currency: string }[];
  expect(new Set(all.map((e) => e.currency))).toEqual(new Set(['PLN', 'EUR']));
  const program = await call('get', `${loyalty}/program`, pl.owner.auth);
  expect(program.body).toMatchObject({ currency: 'PLN', currencies: ['PLN', 'EUR'] });
});

it('a tier by spending never adds zloty to euro', async () => {
  await twoBranches();
  const anna = await signIn(ANNA.email);
  await call('put', `/v1/organizations/${pl.orgId}/loyalty/tiers`, pl.owner.auth, {
    basis: 'spend',
    periodDays: 365,
    tiers: [{ name: 'Gold', threshold: 20000, discountPercent: 10 }],
  }).expect(200);
  await paidVisit(pl, ANNA, anna);
  await paidVisit(lt, ANNA, anna);
  // 120 zł and 120 €, not 240.
  expect((await card(anna, pl)).tier).toMatchObject({ value: 12000, current: null });
  await paidVisit(lt, ANNA, anna);
  expect((await card(anna, pl)).tier).toMatchObject({
    value: 24000,
    currency: 'EUR',
    current: { name: 'Gold' },
  });
  // The discount itself: Gold where the euro were spent, nothing for 120 zł in Poland.
  const there = await book(lt, ANNA, anna);
  expect((await discounts(lt, there.id)).tier).toMatchObject({ name: 'Gold', problem: null });
  const here = await book(pl, ANNA, anna);
  expect((await discounts(pl, here.id)).tier).toBeNull();
  const applyTier = async (place: Place, id: string) =>
    call('post', `${place.base}/appointments/${id}/tier-discount`, pl.owner.auth, {
      version: (await row(id)).version,
    });
  const refused = await applyTier(pl, here.id);
  expect([refused.status, refused.body.error.code]).toEqual([409, 'TIER_NO_DISCOUNT']);
  expect((await applyTier(lt, there.id)).status).toBeLessThan(300);
  expect(await row(there.id)).toMatchObject({ tierDiscountGrosze: 1200 });
});

/** A visit for 8000 Ft (about 90 zł) is a big number, and its bonuses are small money. */
async function hungary() {
  await publishMarket(ctx, 'HU', 'HUF', 'Europe/Budapest');
  pl = await company('Warszawa', PL);
  const hu = await branch(pl.owner, pl.orgId, 'Budapest', { country: 'HU', currency: 'HUF' });
  await ctx.prisma.service.update({
    where: { id: hu.serviceId },
    data: { priceGrosze: 800000 },
  });
  return hu;
}

it('forints do not make a client Gold at the branch in Poland', async () => {
  const hu = await hungary();
  const anna = await signIn(ANNA.email);
  await call('put', `/v1/organizations/${pl.orgId}/loyalty/tiers`, pl.owner.auth, {
    basis: 'spend',
    periodDays: 365,
    tiers: [{ name: 'Gold', threshold: 500000, discountPercent: 10 }],
  }).expect(200);
  await paidVisit(hu, ANNA, anna);
  expect((await discounts(pl, (await book(pl, ANNA, anna)).id)).tier).toBeNull();
  expect((await discounts(hu, (await book(hu, ANNA, anna)).id)).tier).toMatchObject({
    name: 'Gold',
    discountGrosze: 80000,
  });
});

it('a coupon bought with forint bonuses works only where the prices are in forints', async () => {
  const hu = await hungary();
  const anna = await signIn(ANNA.email);
  const loyalty = `/v1/organizations/${pl.orgId}/loyalty`;
  const reward = await call('post', `${loyalty}/rewards`, pl.owner.auth, {
    name: 'Gratis',
    kind: 'discount_percent',
    discountPercent: 100,
    freeServiceId: null,
    cost: 200,
    serviceIds: [],
    couponValidityDays: null,
    sortOrder: 0,
  }).expect(201);
  const { customerId } = await row(await paidVisit(hu, ANNA, anna));
  await call('post', `${loyalty}/accounts/${customerId}/redemptions`, pl.owner.auth, {
    rewardId: reward.body.id,
  }).expect(201);
  const coupon = await ctx.prisma.loyaltyCoupon.findFirstOrThrow();

  const here = (await book(pl, ANNA, anna)).id;
  const there = (await book(hu, ANNA, anna)).id;
  expect((await discounts(pl, here)).available).toMatchObject([
    { id: coupon.id, problem: 'NOT_FOR_SERVICE', discountGrosze: null },
  ]);
  const bySalon = await call('post', `${pl.base}/appointments/${here}/coupons`, pl.owner.auth, {
    version: (await row(here)).version,
    code: coupon.code,
  });
  const mine = (id: string) =>
    call('post', `/v1/client/appointments/${id}/coupons`, anna, { couponId: coupon.id });
  for (const refused of [bySalon, await mine(here)]) {
    expect([refused.status, refused.body.error.code]).toEqual([409, 'COUPON_NOT_FOR_SERVICE']);
  }
  expect((await discounts(hu, there)).available).toMatchObject([
    { id: coupon.id, problem: null, discountGrosze: 800000 },
  ]);
  expect((await mine(there)).status).toBeLessThan(300);
  expect(await row(there)).toMatchObject({ discountGrosze: 800000 });

  // A gift cost nobody any bonuses: it works in every branch.
  await ctx.prisma.loyaltyCoupon.create({
    data: {
      accountId: coupon.accountId,
      code: 'GIFT-GIFT',
      name: 'Urodziny',
      kind: 'discount_percent',
      discountPercent: 10,
      cost: 0,
    },
  });
  expect((await discounts(pl, here)).available).toMatchObject([
    { name: 'Urodziny', problem: null, discountGrosze: 1200 },
  ]);
});

it('a new currency of the branch leaves the old bonuses where they are', async () => {
  pl = await company('Warszawa', PL);
  const anna = await signIn(ANNA.email);
  const marta = await signIn(MARTA.email);
  await paidVisit(pl, ANNA, anna);
  await paidVisit(pl, ANNA, anna);
  const spent = await book(pl, ANNA, anna);
  await pay(pl, spent.id, { paid: true, method: 'cash', bonusGrosze: 2000 });
  const { code } = (await card(anna, pl)).referral;
  const friend = await paidVisit(pl, MARTA, marta, code);
  // 12 + 12 − 20 + 10 + 20 for the friend.
  expect(await balances(anna)).toEqual({ PLN: 34 });
  const promised = await book(pl, ANNA, anna);
  await call('put', `/v1/client/appointments/${promised.id}/bonus`, anna, {
    amountGrosze: 3400,
  }).expect(200);

  // A salon with visits keeps its currency, and the promised bonuses stay with the visit.
  const refused = await change(pl, LT);
  expect([refused.status, refused.body.error.code]).toEqual([422, 'CURRENCY_LOCKED']);
  expect(await row(promised.id)).toMatchObject({ reservedBonusGrosze: 3400 });
  await call('put', `/v1/client/appointments/${promised.id}/bonus`, anna, {
    amountGrosze: 0,
  }).expect(200);

  await changedEarlier(pl, LT);
  expect(await card(anna, pl)).toMatchObject({ currency: 'PLN', balance: 34 });
  expect((await book(pl, ANNA, anna)).available).toBe(0);
  await pay(pl, promised.id);
  expect(await balances(anna)).toEqual({ PLN: 34, EUR: 12 });

  // Payments made in zloty are undone in zloty; paid again, they count in euro, once.
  await pay(pl, spent.id, { paid: false });
  expect(await balances(anna)).toEqual({ PLN: 44, EUR: 12 });
  await pay(pl, friend, { paid: false });
  expect(await balances(anna)).toEqual({ PLN: 24, EUR: 12 });
  expect((await pay(pl, friend)).status).toBe(200);
  expect(await balances(anna)).toEqual({ PLN: 24, EUR: 32 });
  await pay(pl, spent.id);
  expect(await balances(anna)).toEqual({ PLN: 24, EUR: 44 });
  // A branch in zloty again: nobody is refused, and the old bonuses work there.
  await branch(pl.owner, pl.orgId, 'Nowy', PL);
  expect(await balances(anna)).toEqual({ PLN: 24, EUR: 44 });
});

it('payments in both currencies at the same moment, and with a change of the currency', async () => {
  await twoBranches();
  const anna = await signIn(ANNA.email);
  const visits: [Place, string][] = [];
  for (const place of [pl, lt, pl, lt]) visits.push([place, (await book(place, ANNA, anna)).id]);
  const paid = await Promise.all(visits.map(([place, id]) => pay(place, id)));
  expect(paid.map((r) => r.status)).toEqual([200, 200, 200, 200]);
  expect(await accounts()).toEqual([
    { currency: 'EUR', balance: 2400, reservedGrosze: 0 },
    { currency: 'PLN', balance: 2400, reservedGrosze: 0 },
  ]);

  const { id } = await book(lt, ANNA, anna);
  const [reserved, changed] = await Promise.all([
    call('put', `/v1/client/appointments/${id}/bonus`, anna, { amountGrosze: 2400 }),
    change(lt, PL),
  ]);
  expect(changed.status).toBe(422);
  expect(reserved.status).toBe(200);
  expect(await accounts()).toEqual([
    { currency: 'EUR', balance: 2400, reservedGrosze: (await row(id)).reservedBonusGrosze },
    { currency: 'PLN', balance: 2400, reservedGrosze: 0 },
  ]);
});

it('export and erasure of a client cover both accounts', async () => {
  await twoBranches();
  const anna = await signIn(ANNA.email);
  const { customerId } = await row(await paidVisit(lt, ANNA, anna));
  await paidVisit(pl, ANNA, anna);
  const mine = await call('get', '/v1/client/export', anna).expect(200);
  const pairs = (rows: { currency: string; balance: number }[]) =>
    Object.fromEntries(rows.map((r) => [r.currency, r.balance]));
  expect(pairs(mine.body.salons[0].loyalty)).toEqual({ EUR: 12, PLN: 12 });
  const url = `/v1/organizations/${pl.orgId}/customers/${customerId}`;
  const salon = await call('get', `${url}/export`, pl.owner.auth).expect(200);
  expect(pairs(salon.body.loyalty)).toEqual({ EUR: 1200, PLN: 1200 });
  const { version } = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: customerId! } });
  await call('post', `${url}/anonymize`, pl.owner.auth, { version }).expect(200);
  // The amounts stay in the ledger without a name; the client has no card any more.
  expect(await accounts()).toHaveLength(2);
  expect(await cards(anna)).toEqual([]);
});

it('the migration gives every existing account the currency its bonuses had', async () => {
  const migration = readFileSync(
    resolve(__dirname, '../prisma/migrations/20270101160000_bonus_account_currency/migration.sql'),
    'utf8',
  );
  await ctx.prisma.$transaction(async (tx) => {
    for (const statement of [
      `CREATE TEMP TABLE location(id int, organization_id int, currency char(3), created_at int) ON COMMIT DROP`,
      `CREATE TEMP TABLE loyalty_program(id int, organization_id int) ON COMMIT DROP`,
      `CREATE TEMP TABLE loyalty_account(program_id int, customer_id int, balance int) ON COMMIT DROP`,
      `CREATE UNIQUE INDEX "loyalty_account_program_id_customer_id_key" ON loyalty_account(program_id, customer_id)`,
      `INSERT INTO location VALUES (1,1,'PLN',1),(2,2,'EUR',1),(3,3,'EUR',1),(4,3,'PLN',2),(5,4,'CZK',1),(6,4,'EUR',2)`,
      `INSERT INTO loyalty_program VALUES (1,1),(2,2),(3,3),(4,4),(5,5)`,
      `INSERT INTO loyalty_account SELECT id, c, 1000 + c FROM loyalty_program, generate_series(1,2) c`,
      ...migration
        .replace(/^--.*$/gm, '')
        .split(';')
        .filter((s) => s.trim()),
    ])
      await tx.$executeRawUnsafe(statement);
    expect(
      await tx.$queryRaw`SELECT program_id AS p, currency, sum(balance)::int AS sum
        FROM loyalty_account GROUP BY 1, 2 ORDER BY 1`,
    ).toEqual(
      ['PLN', 'EUR', 'PLN', 'CZK', 'PLN'].map((currency, i) => ({ p: i + 1, currency, sum: 2003 })),
    );
    await tx.$executeRaw`INSERT INTO loyalty_account VALUES (1, 1, 5, 'EUR')`;
  });
});
