import { onTestFinished } from 'vitest';
import type { TestContext } from './helpers';

/** Publish a suspension for the duration of a test, including requests outside our transaction. */
export async function suspendMarket({ prisma }: TestContext, at = new Date()) {
  const first = { countryCode_version: { countryCode: 'PL', version: 1 } };
  const second = { countryCode_version: { countryCode: 'PL', version: 2 } };
  await prisma.$transaction(async (tx) => {
    const current = await tx.countrySettings.update({ where: first, data: { validTo: at } });
    await tx.countrySettings.create({
      data: { ...current, version: 2, validFrom: at, validTo: null, marketEnabled: false },
    });
  });
  onTestFinished(async () => {
    await prisma.$transaction([
      prisma.countrySettings.delete({ where: second }),
      prisma.countrySettings.update({ where: first, data: { validTo: null } }),
    ]);
  });
}

/** Temporary non-launch markets for the real registration and booking scenarios. */
export async function publishMarket(
  { prisma }: TestContext,
  countryCode: string,
  currency: string,
  timezone: string,
) {
  const extra = !(await prisma.country.findUnique({ where: { iso2: countryCode } }));
  if (extra) await prisma.country.create({ data: { iso2: countryCode, name: countryCode } });
  const seed = await prisma.countrySettings.findFirstOrThrow({ where: { countryCode: 'PL' } });
  await prisma.countrySettings.create({
    data: { ...seed, countryCode, currency, timezone, postalCodePattern: '^.{3,12}$' },
  });
  onTestFinished(async () => {
    await prisma.countrySettings.delete({
      where: { countryCode_version: { countryCode, version: seed.version } },
    });
    if (extra) {
      await prisma.location.deleteMany({ where: { country: countryCode } });
      await prisma.country.delete({ where: { iso2: countryCode } });
    }
  });
}
