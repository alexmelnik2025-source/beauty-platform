import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createTestApp, resetState, type TestContext } from './helpers';
import { publishMarket, suspendMarket } from './country-fixture';

const path = '/v1/client/market';
const address = {
  street: ' Długa 1 ',
  postalCode: '00-001',
  city: 'Warszawa',
  phone: '501 234 567',
};
let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});
beforeEach(async () => {
  await resetState(ctx);
});
afterAll(async () => {
  await ctx.app.close();
});

async function session(email = 'anna@example.com') {
  await ctx.http().post('/v1/client/auth/code').send({ email, locale: 'pl' }).expect(202);
  const code = ctx.mail.lastTo(email)?.text.match(/\b(\d{6})\b/)?.[1];
  const res = await ctx
    .http()
    .post('/v1/client/auth/verify')
    .send({ email, code, clientType: 'mobile' })
    .expect(200);
  return { Authorization: 'Bearer ' + res.body.token };
}

it('keeps one explicit choice per account across language and address changes', async () => {
  await ctx.http().get(path).expect(401);
  await ctx.http().put(path).send({ country: 'PL', address }).expect(401);
  const auth = await session();
  const read = () => ctx.http().get(path).set(auth).expect(200);
  expect((await read()).body.selection).toBeNull();
  const save = (value: typeof address | null) =>
    ctx.http().put(path).set(auth).send({ country: 'PL', address: value }).expect(200);
  const bob = await session('bob@example.com');
  const saved = await save(address);
  expect(saved.body.selection.address).toEqual({
    ...address,
    street: 'Długa 1',
    phone: '+48501234567',
  });
  await ctx.http().patch('/v1/client/me').set(auth).send({ locale: 'uk' }).expect(200);
  expect((await read()).body).toEqual(saved.body);
  expect((await ctx.http().get(path).set(bob).expect(200)).body.selection).toBeNull();
  expect(
    (
      await ctx
        .http()
        .get(path + '/countries')
        .expect(200)
    ).body.selection,
  ).toBeNull();
  const edited = await save({ ...address, street: 'Nowa 4', phone: '+48 501-234-567' });
  expect((await read()).body.selection.address.street).toBe('Nowa 4');
  expect((await ctx.http().get('/v1/client/export').set(auth).expect(200)).body.market).toEqual(
    edited.body.selection,
  );
  await save(null);
  expect((await read()).body.selection).toEqual({ country: 'PL', address: null });
});

it('rejects invalid fields and disabled or unknown countries without replacing the address', async () => {
  const auth = await session();
  const save = (country: string, value = address) =>
    ctx.http().put(path).set(auth).send({ country, address: value });
  const saved = await save('PL').expect(200);
  const invalid = await save('PL', {
    ...address,
    phone: '+371501234567',
    postalCode: '00001',
  }).expect(400);
  expect(invalid.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
    'address.phone',
    'address.postalCode',
  ]);
  await save('PL', { ...address, city: ' ' }).expect(400);
  await suspendMarket(ctx);
  for (const country of ['PL', 'LV', 'ZZ']) {
    const result = await save(country).expect(400);
    expect(result.body.error.details[0].path).toBe('country');
  }
  expect((await ctx.http().get(path).set(auth).expect(200)).body).toEqual({
    selection: saved.body.selection,
    countries: [],
  });
});

it('uses the published address order, phone, postal code and currency of another market', async () => {
  await publishMarket(ctx, 'LV', 'EUR', 'Europe/Riga');
  await ctx.prisma.countrySettings.update({
    where: { countryCode_version: { countryCode: 'LV', version: 1 } },
    data: {
      phonePrefix: '+371',
      localPhonePattern: '^[0-9]{8}$',
      postalCodePattern: '^LV-[0-9]{4}$',
      addressFields: ['city', 'street', 'postalCode'],
      defaultLanguage: 'en',
    },
  });
  const auth = await session();
  const selection = {
    country: 'LV',
    address: { street: 'Brīvības 1', city: 'Rīga', postalCode: 'LV-1001', phone: '20123456' },
  };
  const result = await ctx.http().put(path).set(auth).send(selection).expect(200);
  expect(result.body.countries[0]).toMatchObject({
    country: 'LV',
    currency: 'EUR',
    currencyPrecision: 2,
    addressFields: ['city', 'street', 'postalCode'],
  });
  expect(result.body.selection.address.phone).toBe('+37120123456');
  await ctx.http().put(path).set(auth).send({ country: 'LV', address }).expect(400);
});

it('accepts earlier country publications without guessing address rules for them', async () => {
  await ctx.prisma.$transaction(async (tx) => {
    // Every EU country has settings of its own now.
    await tx.country.create({ data: { iso2: 'NO', name: 'Norge' } });
    await tx.$executeRaw`INSERT INTO country_settings
      (country_code,version,valid_from,market_enabled,currency,currency_precision,languages,default_language,timezone,phone_prefix,postal_code_pattern)
      VALUES ('NO',20261220,now(),true,'NOK',2,ARRAY['en'],'en','Europe/Oslo','+47','^.+$')`;
    const settings = await tx.countrySettings.findUniqueOrThrow({
      where: { countryCode_version: { countryCode: 'NO', version: 20261220 } },
    });
    expect(settings.addressFields).toEqual([]);
    expect(settings.localPhonePattern).toBeNull();
    await tx.countrySettings.delete({
      where: { countryCode_version: { countryCode: 'NO', version: 20261220 } },
    });
    await tx.country.delete({ where: { iso2: 'NO' } });
  });
});
