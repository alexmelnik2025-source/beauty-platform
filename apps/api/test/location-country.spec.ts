import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { purchaseMarket } from '../src/shop/country-settings';
import { publishMarket, suspendMarket } from './country-fixture';
import {
  createTestApp,
  LOCATION,
  openPanel,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
});

it('backfills Poland without relabelling existing currencies', async () => {
  const migration = readFileSync(
    resolve(__dirname, '../prisma/migrations/20261220221500_location_country/migration.sql'),
    'utf8',
  );
  await ctx.prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('CREATE TEMP TABLE location(currency char(3)) ON COMMIT DROP');
    await tx.$executeRawUnsafe("INSERT INTO location VALUES ('PLN'), ('EUR')");
    // PostgreSQL does not permit a temporary FK to a permanent table.
    await tx.$executeRawUnsafe(
      'CREATE TEMP TABLE country(iso2 char(2) PRIMARY KEY) ON COMMIT DROP',
    );
    await tx.$executeRawUnsafe("INSERT INTO country VALUES ('PL')");
    for (const statement of migration
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s && s !== 'BEGIN' && s !== 'COMMIT'))
      await tx.$executeRawUnsafe(statement);
    expect(await tx.$queryRaw`SELECT country, currency FROM location ORDER BY currency`).toEqual([
      { country: 'PL', currency: 'EUR' },
      { country: 'PL', currency: 'PLN' },
    ]);
  });
});

it('uses only published countries with a supported currency, independent of company, language and time zone', async () => {
  const { auth } = await signUp(ctx, 'owner@example.com');
  await publishMarket(ctx, 'LV', 'EUR', 'Europe/Riga');
  await publishMarket(ctx, 'LT', 'EUR', 'Europe/Vilnius');
  await publishMarket(ctx, 'DE', 'XYZ', 'Europe/Berlin');
  await suspendMarket(ctx);
  const orgPath = '/v1/organizations';
  const choices = await ctx
    .http()
    .get(orgPath + '/location-countries')
    .set(auth)
    .expect(200);
  expect(choices.body.map((c: { country: string }) => c.country)).toEqual(
    // Poland first; Germany has an unknown currency here. The Market does not matter.
    'PL AT BE BG CY CZ DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PT RO SE SI SK US'.split(' '),
  );
  const org = await ctx
    .http()
    .post(orgPath)
    .set(auth)
    .send({ name: 'Salon', country: 'PL' })
    .expect(201);
  const base = orgPath + '/' + org.body.id + '/locations';
  const create = (fields: object) =>
    ctx
      .http()
      .post(base)
      .set(auth)
      .send({ ...LOCATION, ...fields });
  for (const fields of [{ country: 'ZZ' }, { country: 'DE' }, { country: 'LV', currency: 'PLN' }]) {
    const res = await create(fields).expect(400);
    expect(res.body.error.details[0].path).toBe('currency' in fields ? 'currency' : 'country');
  }
  const { body: loc } = await create({ country: 'LV' }).expect(201);
  expect(loc).toMatchObject({ country: 'LV', currency: 'EUR', timezone: 'Europe/Riga' });
  const patch = (fields: object) =>
    ctx
      .http()
      .patch(base + '/' + loc.id)
      .set(auth)
      .send({ version: loc.version, ...fields });
  await patch({ currency: 'PLN' }).expect(400);
  const saved = await patch({ country: 'LT' }).expect(200);
  expect(saved.body).toMatchObject({ country: 'LT', currency: 'EUR', timezone: 'Europe/Riga' });
  expect(
    (
      await ctx
        .http()
        .get(orgPath + '/' + org.body.id)
        .set(auth)
    ).body.country,
  ).toBe('PL');
  await ctx
    .http()
    .patch(orgPath + '/' + org.body.id)
    .set(auth)
    .send({ country: 'LV' })
    .expect(200);
  expect(await purchaseMarket(ctx.prisma, loc.id)).toMatchObject({ countryCode: 'LT' });
});

it('keeps mismatches through unrelated edits and lists them only for platform admins until corrected', async () => {
  const owner = await signUp(ctx, 'owner@example.com');
  const admin = await signUp(ctx, 'admin@example.com');
  await openPanel(ctx, admin);
  const org = await ctx
    .http()
    .post('/v1/organizations')
    .set(owner.auth)
    .send({ name: 'Salon' })
    .expect(201);
  const base = '/v1/organizations/' + org.body.id + '/locations';
  const { body: loc } = await ctx.http().post(base).set(owner.auth).send(LOCATION).expect(201);
  await ctx.prisma.location.update({ where: { id: loc.id }, data: { currency: 'EUR' } });
  expect(await purchaseMarket(ctx.prisma, loc.id)).toBeNull();
  const saved = await ctx
    .http()
    .patch(base + '/' + loc.id)
    .set(owner.auth)
    .send({ version: loc.version, city: 'Poznań' })
    .expect(200);
  expect(saved.body).toMatchObject({ country: 'PL', currency: 'EUR' });
  const review = '/v1/admin/locations/currency-review';
  await ctx.http().get(review).expect(401);
  await ctx.http().get(review).set(owner.auth).expect(404);
  expect((await ctx.http().get(review).set(admin.auth).expect(200)).body).toEqual([
    {
      id: loc.id,
      name: loc.name,
      slug: loc.slug,
      country: 'PL',
      currency: 'EUR',
      expectedCurrency: 'PLN',
    },
  ]);
  await ctx
    .http()
    .patch(base + '/' + loc.id)
    .set(owner.auth)
    .send({ version: saved.body.version, country: 'PL', currency: 'PLN' })
    .expect(200);
  expect((await ctx.http().get(review).set(admin.auth).expect(200)).body).toEqual([]);
});
