import { AppException } from '../common/app-exception';
import { CURRENCIES } from '../common/currency';
import type { Prisma } from '../generated/prisma/client';

/** The database guarantees at most one matching published version, including during a switch. */
export function countrySettingsAt(db: Prisma.TransactionClient, countryCode: string, at: Date) {
  return db.countrySettings.findFirst({
    where: {
      countryCode,
      validFrom: { lte: at },
      OR: [{ validTo: null }, { validTo: { gt: at } }],
    },
  });
}

/** Only for new purchases. Existing orders and reservations keep their original terms. */
export async function purchaseMarket(db: Prisma.TransactionClient, locationId: string) {
  // Until A02 gives Location its own country, the organization is the only seller country on file.
  const location = await db.location.findUniqueOrThrow({
    where: { id: locationId },
    select: { currency: true, organization: { select: { country: true } } },
  });
  const settings = await countrySettingsAt(db, location.organization.country, new Date());
  // Existing product prices are in hundredths. Never reinterpret them in another unit.
  if (
    !settings?.marketEnabled ||
    settings.currency !== location.currency ||
    settings.currencyPrecision !== 2 ||
    !CURRENCIES.some((code) => code === settings.currency)
  )
    return null;
  return settings;
}

export async function requirePurchaseMarket(db: Prisma.TransactionClient, locationId: string) {
  const market = await purchaseMarket(db, locationId);
  if (!market) throw new AppException(409, 'MARKET_UNAVAILABLE', 'New purchases are unavailable');
  return market;
}
