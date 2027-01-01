import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { countrySettingsAt } from '../src/shop/country-settings';
import { suspendMarket } from './country-fixture';
import { createTestApp, type TestContext } from './helpers';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

describe('country settings', () => {
  it('lists the EU members and the USA and opens the Market only in Poland', async () => {
    const countries = await ctx.prisma.country.findMany({ orderBy: { iso2: 'asc' } });
    expect(countries.map((country) => country.iso2)).toEqual(
      'AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK US'.split(
        ' ',
      ),
    );
    expect(countries).toContainEqual({ iso2: 'PL', name: 'Polska' });
    const now = new Date();
    const settings = await countrySettingsAt(ctx.prisma, 'PL', now);
    expect(settings).toMatchObject({
      version: 1,
      marketEnabled: true,
      currency: 'PLN',
      currencyPrecision: 2,
      languages: expect.arrayContaining(['pl', 'en', 'uk', 'ru']),
      defaultLanguage: 'pl',
      timezone: 'Europe/Warsaw',
      phonePrefix: '+48',
    });
    const postalCode = new RegExp(settings!.postalCodePattern);
    expect('00-001').toMatch(postalCode);
    expect('00001').not.toMatch(postalCode);
    expect(await ctx.prisma.countrySettings.count({ where: { marketEnabled: true } })).toBe(1);
    // A salon may open in Latvia (owner 01.01.2027), its Market may not.
    expect(await countrySettingsAt(ctx.prisma, 'LV', now)).toMatchObject({
      version: 1,
      marketEnabled: false,
      currency: 'EUR',
    });
    expect(await countrySettingsAt(ctx.prisma, 'US', now)).toMatchObject({
      marketEnabled: false,
      currency: 'USD',
    });
    expect(await countrySettingsAt(ctx.prisma, 'ZZ', now)).toBeNull();
  });

  it('switches at the exact boundary and rejects overlapping versions in PostgreSQL', async () => {
    const boundary = new Date(Date.now() + 86400000);
    await suspendMarket(ctx, boundary);
    const previous = await countrySettingsAt(ctx.prisma, 'PL', new Date(boundary.getTime() - 1));
    expect(previous).toMatchObject({ version: 1, marketEnabled: true });
    expect(await countrySettingsAt(ctx.prisma, 'PL', boundary)).toMatchObject({
      version: 2,
      marketEnabled: false,
    });
    expect(
      await countrySettingsAt(ctx.prisma, 'PL', new Date(previous!.validFrom.getTime() - 1)),
    ).toBeNull();
    await expect(
      ctx.prisma.countrySettings.create({
        data: {
          ...previous!,
          version: 3,
          validFrom: new Date(boundary.getTime() - 1),
          validTo: null,
        },
      }),
    ).rejects.toThrow(/country_settings_no_overlap/);
  });
});

it('publishes only one of two concurrent versions for the same country and interval', async () => {
  const at = new Date();
  const seed = await countrySettingsAt(ctx.prisma, 'PL', at);
  // A country without settings of its own.
  const countryCode = 'NO';
  await ctx.prisma.country.create({ data: { iso2: countryCode, name: 'Norge' } });
  const publish = (version: number) =>
    ctx.prisma.countrySettings.create({
      data: {
        ...seed!,
        countryCode,
        version,
        currency: 'NOK',
        timezone: 'Europe/Oslo',
        validFrom: at,
        validTo: null,
      },
    });
  try {
    const results = await Promise.allSettled([publish(1), publish(2)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const winner = results.find((r) => r.status === 'fulfilled')!;
    expect(await countrySettingsAt(ctx.prisma, countryCode, at)).toEqual(winner.value);
  } finally {
    await ctx.prisma.countrySettings.deleteMany({ where: { countryCode, validFrom: at } });
    await ctx.prisma.country.delete({ where: { iso2: countryCode } });
  }
});
