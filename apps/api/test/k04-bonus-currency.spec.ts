import { afterAll, beforeAll, beforeEach, expect, it, onTestFinished } from 'vitest';
import { OutboxService, POINTS_EXPIRING } from '../src/booking/outbox.service';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { publishMarket } from './country-fixture';
import {
  createTestApp,
  expectError,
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
 * or converted. A company has one balance per client, so all its bonuses have one currency.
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
    const till = await call(
      'get',
      `${place.base}/reports/till-close?date=${today}`,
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

it('a company in both countries: its bonuses stay in zloty and only the Polish branch uses them', async () => {
  // The euro branch is the older one: zloty still wins, as before.
  pl = await company('Warszawa', PL);
  lt = await branch(pl.owner, pl.orgId, 'Vilnius', LT);
  await ctx.prisma.location.update({
    where: { id: lt.locationId },
    data: { createdAt: new Date(0) },
  });
  const [anna, marta] = [await signIn(ANNA.email), await signIn(MARTA.email)];
  await paidVisit(lt, ANNA, anna);
  expect(await card(anna, pl)).toMatchObject({ currency: 'PLN', balance: 0 });
  await paidVisit(pl, ANNA, anna);
  await paidVisit(pl, ANNA, anna);
  expect(await card(anna, pl)).toMatchObject({ currency: 'PLN', balance: 24 });
  const abroad = await book(lt, ANNA, anna);
  expect(abroad.available).toBe(0);
  const taken = await pay(lt, abroad.id, { paid: true, method: 'cash', bonusGrosze: 2000 });
  expect(taken.status).toBe(409);
  const { code } = (await card(anna, pl)).referral;
  expectError((await book(lt, MARTA, marta, code)).res.body, 'PROMO_NOT_FOUND');
  expect((await card(anna, pl)).balance).toBe(24);
});

it('bonuses clients already have never change their currency', async () => {
  lt = await company('Vilnius', LT);
  const anna = await signIn(ANNA.email);
  const change = async (data: object) =>
    call('patch', lt.base, lt.owner.auth, {
      version: (await ctx.prisma.location.findUniqueOrThrow({ where: { id: lt.locationId } }))
        .version,
      ...data,
    });
  const add = (market: object) =>
    call('post', `/v1/organizations/${lt.orgId}/locations`, lt.owner.auth, {
      ...LOCATION,
      name: 'Nowy',
      ...market,
    });
  // Nobody has bonuses: the currency may change.
  expect((await change(PL)).status).toBe(200);
  expect((await change(LT)).status).toBe(200);

  await paidVisit(lt, ANNA, anna);
  const refused = await change(PL);
  expect(refused.status).toBe(409);
  expectError(refused.body, 'BONUS_CURRENCY_IN_USE');
  // A Polish branch would turn 12 € into 12 zł in the same way.
  const opened = await add(PL);
  expect(opened.status).toBe(409);
  expectError(opened.body, 'BONUS_CURRENCY_IN_USE');
  expect(await ctx.prisma.location.count()).toBe(1);
  expect(await card(anna, lt)).toMatchObject({ currency: 'EUR', balance: 12 });
  // What does not touch the bonuses is free: other settings, another country with the euro.
  expect((await change({ city: 'Kaunas' })).status).toBe(200);
  expect((await add({ country: 'LV', currency: 'EUR' })).status).toBe(201);
});

it('a payment and a change of the currency at the same moment: one of them, never 12 zł for 12 €', async () => {
  lt = await company('Vilnius', LT);
  const anna = await signIn(ANNA.email);
  const { id } = await book(lt, ANNA, anna);
  const { version } = await ctx.prisma.location.findUniqueOrThrow({
    where: { id: lt.locationId },
  });
  const [, changed] = await Promise.all([
    pay(lt, id),
    call('patch', lt.base, lt.owner.auth, { version, ...PL }),
  ]);
  const mine = await card(anna, lt);
  const { currency } = await ctx.prisma.location.findUniqueOrThrow({
    where: { id: lt.locationId },
  });
  expect(mine.currency).toBe(currency);
  if (currency === 'EUR') expect([changed.status, mine.balance]).toEqual([409, 12]);
  else expect(changed.status).toBe(200);
});
