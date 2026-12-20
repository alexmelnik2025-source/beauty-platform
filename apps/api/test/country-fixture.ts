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
