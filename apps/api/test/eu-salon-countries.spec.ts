import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { addDays, localToday, zonedToInstant } from '../src/scheduling/time';
import { locationCountries } from '../src/shop/country-settings';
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

/** Owner 01.01.2027: a salon opens in any EU country, the Market for everybody only in Poland. */
let ctx: TestContext;
let owner: SignedInUser;
let orgId: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  const org = await ctx
    .http()
    .post('/v1/organizations')
    .set(owner.auth)
    .send({ name: 'Salonas', country: 'PL' })
    .expect(201);
  orgId = org.body.id;
});

const locations = () => `/v1/organizations/${orgId}/locations`;
const call = (method: 'post' | 'patch' | 'put', path: string, body: object, status: number) =>
  ctx.http()[method](path).set(owner.auth).send(body).expect(status);
const read = async (path: string) => (await ctx.http().get(path).set(owner.auth).expect(200)).body;
async function open(fields: object) {
  const { body } = await call('post', locations(), { ...LOCATION, ...fields }, 201);
  return { ...body, base: `${locations()}/${body.id}` };
}
const move = async (base: string, fields: object, status: number) =>
  call('patch', base, { version: (await read(base)).version, ...fields }, status);

const COUNTRIES: [string, string, string, string, string[], string[]][] = [
  ['PL', 'PLN', 'Europe/Warsaw', '+48', ['00-001'], ['00001']],
  ['AT', 'EUR', 'Europe/Vienna', '+43', ['1010'], ['0999', '10100']],
  ['BE', 'EUR', 'Europe/Brussels', '+32', ['1000'], ['100']],
  ['BG', 'EUR', 'Europe/Sofia', '+359', ['1000'], ['10000']],
  ['CY', 'EUR', 'Asia/Nicosia', '+357', ['1010'], ['101']],
  ['CZ', 'CZK', 'Europe/Prague', '+420', ['110 00', '11000'], ['1100']],
  ['DE', 'EUR', 'Europe/Berlin', '+49', ['10115', '01067'], ['1011']],
  ['DK', 'DKK', 'Europe/Copenhagen', '+45', ['1050', '0800'], ['105']],
  ['EE', 'EUR', 'Europe/Tallinn', '+372', ['10111'], ['1011']],
  ['ES', 'EUR', 'Europe/Madrid', '+34', ['28013', '08001', '52001'], ['53001', '00001']],
  ['FI', 'EUR', 'Europe/Helsinki', '+358', ['00100'], ['0010']],
  ['FR', 'EUR', 'Europe/Paris', '+33', ['75001', '01000'], ['7500']],
  ['GR', 'EUR', 'Europe/Athens', '+30', ['105 57', '10557'], ['1055']],
  ['HR', 'EUR', 'Europe/Zagreb', '+385', ['10000'], ['1000']],
  ['HU', 'HUF', 'Europe/Budapest', '+36', ['1051'], ['10511']],
  [
    'IE',
    'EUR',
    'Europe/Dublin',
    '+353',
    ['D02 AF30', 'D02AF30', 'd02 af30', 'D6W XY00', 'T12 X7PV', 'A65 F4E2'],
    ['D02', 'B02 AF30', 'D02 OO30', '12345'],
  ],
  ['IT', 'EUR', 'Europe/Rome', '+39', ['00187'], ['0018']],
  ['LT', 'EUR', 'Europe/Vilnius', '+370', ['01103', 'LT-01103'], ['0110', 'LV-01103']],
  ['LU', 'EUR', 'Europe/Luxembourg', '+352', ['1118', 'L-1118'], ['11180']],
  ['LV', 'EUR', 'Europe/Riga', '+371', ['LV-1050', '1050'], ['10500']],
  ['MT', 'EUR', 'Europe/Malta', '+356', ['VLT 1117', 'VLT1117'], ['1117']],
  ['NL', 'EUR', 'Europe/Amsterdam', '+31', ['1012 JS', '1012JS'], ['1012']],
  ['PT', 'EUR', 'Europe/Lisbon', '+351', ['1100-148'], ['1100']],
  ['RO', 'RON', 'Europe/Bucharest', '+40', ['010011'], ['01001']],
  ['SE', 'SEK', 'Europe/Stockholm', '+46', ['111 20', '11120'], ['1112']],
  ['SI', 'EUR', 'Europe/Ljubljana', '+386', ['1000'], ['10000']],
  ['SK', 'EUR', 'Europe/Bratislava', '+421', ['811 01', '81101', '040 01'], ['8110']],
];

it.each(COUNTRIES)(
  'opens a salon in %s with its currency, time zone and postal codes',
  async (country, currency, timezone, phonePrefix, good, bad) => {
    const settings = await ctx.prisma.countrySettings.findFirstOrThrow({
      where: { countryCode: country },
    });
    expect(settings).toMatchObject({ phonePrefix, marketEnabled: country === 'PL' });
    const pattern = new RegExp(settings.postalCodePattern);
    for (const code of good) expect(code).toMatch(pattern);
    for (const code of bad) expect(code).not.toMatch(pattern);
    for (const postalCode of good) await open({ country, postalCode });
    const salon = await open({ country, postalCode: good[0] });
    expect(salon).toMatchObject({ country, currency, timezone, postalCode: good[0] });
  },
);

it('lists all 27 countries, and an older client without a country still opens in Poland', async () => {
  const choices = await read('/v1/organizations/location-countries');
  expect(choices).toHaveLength(27);
  expect(choices[0]).toMatchObject({ country: 'PL', currency: 'PLN' });
  expect(await open({})).toMatchObject({ country: 'PL', currency: 'PLN' });
});

it('can run again and keeps settings a country already has', async () => {
  const sql = readFileSync(
    resolve(__dirname, '../prisma/migrations/20270101170000_eu_salon_countries/migration.sql'),
    'utf8',
  );
  const all = () => ctx.prisma.countrySettings.findMany({ orderBy: { countryCode: 'asc' } });
  const before = await all();
  await ctx.prisma.$executeRawUnsafe(sql);
  expect(await all()).toEqual(before);

  const latvia = { countryCode_version: { countryCode: 'LV', version: 1 } };
  const own = await ctx.prisma.countrySettings.update({
    where: latvia,
    data: { marketEnabled: true },
  });
  const estonia = { countryCode_version: { countryCode: 'EE', version: 1 } };
  const removed = await ctx.prisma.countrySettings.delete({ where: estonia });
  try {
    await ctx.prisma.$executeRawUnsafe(sql);
    expect(await ctx.prisma.countrySettings.findUnique({ where: latvia })).toEqual(own);
    expect(await locationCountries(ctx.prisma)).toHaveLength(27);
  } finally {
    await ctx.prisma.countrySettings.update({ where: latvia, data: { marketEnabled: false } });
    await ctx.prisma.countrySettings.update({
      where: estonia,
      data: { validFrom: removed.validFrom },
    });
  }
});

async function equip(base: string) {
  const { body: service } = await call(
    'post',
    `${base}/services`,
    { name: 'Kirpimas', durationMinutes: 30, priceGrosze: 2500 },
    201,
  );
  const { body: staff } = await call(
    'post',
    `${base}/staff`,
    { displayName: 'Jonas', serviceIds: [service.id] },
    201,
  );
  await call(
    'put',
    `${base}/staff/${staff.id}/working-hours`,
    {
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        intervals: [{ start: '00:00', end: '23:59' }],
      })),
    },
    200,
  );
  return { serviceId: service.id as string, staffId: staff.id as string };
}

it('runs a salon in Lithuania in euro: booking, payment, products, till, vouchers, reports', async () => {
  const salon = await open({ country: 'LT', postalCode: 'LT-01103' });
  const { base } = salon;
  expect(salon).toMatchObject({ currency: 'EUR', timezone: 'Europe/Vilnius', clientShop: false });
  expect((await read(locations()))[0].clientShop).toBe(false);
  const { serviceId, staffId } = await equip(base);
  await move(base, { onlineBookingEnabled: true, ...LEGAL_TEXTS }, 200);

  // Online: the client books in euro and in the salon's own time.
  const day = addDays(localToday(Date.now(), 'Europe/Vilnius'), 2);
  const start = new Date(zonedToInstant(day, 10 * 60, 'Europe/Vilnius')).toISOString();
  const pub = `/v1/public/locations/${salon.slug}`;
  expect((await ctx.http().get(pub).expect(200)).body).toMatchObject({
    currency: 'EUR',
    timezone: 'Europe/Vilnius',
  });
  const { body: hold } = await ctx
    .http()
    .post(`${pub}/holds`)
    .send({ serviceId, staffId, start })
    .expect(201);
  expect(hold).toMatchObject({ priceGrosze: 2500, currency: 'EUR' });
  const email = 'rasa.client@example.com';
  await ctx
    .http()
    .post(`/v1/public/holds/${hold.holdId}/code`)
    .send({
      holdToken: hold.holdToken,
      name: 'Rasa',
      phone: '+370 612 34567',
      email,
      locale: 'en',
      acceptTerms: true,
    })
    .expect(202);
  const code = ctx.mail.lastTo(email)!.text.match(/\b(\d{6})\b/)![1];
  const confirmed = await ctx
    .http()
    .post(`/v1/public/holds/${hold.holdId}/confirm`)
    .send({ holdToken: hold.holdToken, code })
    .expect(200);
  const { body: list } = await ctx.http().get('/v1/public/locations').expect(200);
  expect(JSON.stringify(list)).toContain(salon.slug);
  for (const search of ['+37061234567', '061234567', '612 34567'])
    expect(
      await read(`/v1/organizations/${orgId}/customers?search=${encodeURIComponent(search)}`),
      search,
    ).toEqual([expect.objectContaining({ name: 'Rasa' })]);

  // A product: for sale at the salon, never in the Market.
  const products = `${base}/products`;
  const body = { name: 'Aliejus', priceGrosze: 1200, stockQuantity: 5, inSalonShop: true };
  const card = await ctx.prisma.catalogProduct.create({ data: { name: 'Aliejus' } });
  const shared = { catalogProductId: card.id, inMarketplace: true };
  expectError(
    (await call('post', products, { ...body, ...shared }, 409)).body,
    'MARKET_UNAVAILABLE',
  );
  const { body: oil } = await call('post', products, body, 201);
  expectError(
    (await call('patch', `${products}/${oil.id}`, shared, 409)).body,
    'MARKET_UNAVAILABLE',
  );
  expect(await read(products)).toMatchObject({
    clientShop: false,
    products: [{ id: oil.id, canPublishToMarket: false, inMarketplace: false }],
  });
  expect(await ctx.prisma.product.findUnique({ where: { id: oil.id } })).toMatchObject({
    country: 'LT',
    currency: 'EUR',
  });
  // The client sees no shop of the salon, neither on its page nor at the booking.
  expect((await ctx.http().get(`${pub}/products`).expect(200)).body.products).toEqual([]);
  const token = confirmed.body.manageToken;
  expect(
    (await ctx.http().get(`/v1/public/appointments/${token}/products`).expect(200)).body,
  ).toMatchObject({ reservations: [], available: [] });
  const shop = await ctx.http().get('/v1/public/shop/products').query({ country: 'PL' });
  expect(JSON.stringify(shop.body)).not.toContain('Aliejus');

  // Today's visit with a product, paid in cash; then a sale without a visit.
  const today = localToday(Date.now(), 'Europe/Vilnius');
  const { body: visit } = await call(
    'post',
    `${base}/appointments`,
    {
      staffId,
      serviceId,
      start: new Date(zonedToInstant(today, 5, 'Europe/Vilnius')).toISOString(),
      customer: { name: 'Rasa', phone: '+37061234567' },
      alreadyHappened: true,
      paid: true,
      paymentMethod: 'cash',
    },
    201,
  );
  await call(
    'post',
    `${base}/appointments/${visit.id}/products`,
    { productId: oil.id, quantity: 1 },
    201,
  );
  const item = { productId: oil.id, quantity: 1, available: 4, unitPriceGrosze: 1200 };
  const counter = await ctx
    .http()
    .post(`${base}/counter-sales`)
    .set(owner.auth)
    .set('Idempotency-Key', randomUUID())
    .send({ items: [item], paymentMethod: 'cash' });
  expect(counter.status, JSON.stringify(counter.body)).toBe(201);
  expect((await read(products)).products[0].stockQuantity).toBe(3);

  const { body: voucher } = await call(
    'post',
    `${base}/gift-vouchers`,
    { amountGrosze: 5000 },
    201,
  );
  expect(voucher).toMatchObject({ amountGrosze: 5000, soldDate: today });
  const report = await read(`${base}/reports?from=${today}&to=${today}`);
  expect(report).toMatchObject({
    location: { currency: 'EUR', timezone: 'Europe/Vilnius' },
    totals: { revenueGrosze: 2500 },
    products: { quantity: 2, totalGrosze: 2400 },
    counterSales: { totalGrosze: 1200 },
    giftVouchers: { soldGrosze: 5000 },
  });
});

it('refuses a currency change once the salon has amounts, and moves within one currency', async () => {
  const empty = await open({});
  expect((await move(empty.base, { country: 'LT' }, 400)).body).toBeDefined();
  await move(empty.base, { country: 'LT', currency: 'EUR' }, 200);

  const polish = await open({});
  await equip(polish.base);
  const refused = await move(polish.base, { country: 'LT', currency: 'EUR', city: 'Vilnius' }, 422);
  expect(refused.body.error).toMatchObject({
    code: 'CURRENCY_LOCKED',
    details: [{ path: 'country' }],
  });
  expect(await read(polish.base)).toMatchObject({
    country: 'PL',
    currency: 'PLN',
    city: LOCATION.city,
  });

  const { body: oil } = await call(
    'post',
    `${empty.base}/products`,
    { name: 'Aliejus', priceGrosze: 1200 },
    201,
  );
  await move(empty.base, { country: 'LV', currency: 'EUR' }, 200);
  expect(await ctx.prisma.product.findUnique({ where: { id: oil.id } })).toMatchObject({
    country: 'LV',
    currency: 'EUR',
    priceGrosze: 1200,
  });
  await move(empty.base, { country: 'CZ', currency: 'CZK' }, 422);
});

it('counts the bonuses of the company unless another salon keeps their currency', async () => {
  const first = await open({});
  await ctx.prisma.loyaltyProgram.create({ data: { organizationId: orgId, enabled: true } });
  await move(first.base, { country: 'LT', currency: 'EUR' }, 422);
  await open({});
  await move(first.base, { country: 'LT', currency: 'EUR' }, 200);
});
