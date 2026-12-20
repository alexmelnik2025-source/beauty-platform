import { AppException } from '../common/app-exception';
import { CURRENCIES } from '../common/currency';
import type { CountrySettings, Prisma } from '../generated/prisma/client';

function publishedAt(at: Date) {
  return { validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] };
}

/** The database guarantees at most one matching published version, including during a switch. */
export function countrySettingsAt(db: Prisma.TransactionClient, countryCode: string, at: Date) {
  return db.countrySettings.findFirst({ where: { countryCode, ...publishedAt(at) } });
}

// Existing prices are in hundredths. Never reinterpret them in another unit.
function supported(settings: CountrySettings) {
  return (
    settings.marketEnabled &&
    settings.currencyPrecision === 2 &&
    CURRENCIES.some((code) => code === settings.currency)
  );
}

export async function locationCountries(db: Prisma.TransactionClient) {
  const versions = await db.countrySettings.findMany({
    where: { ...publishedAt(new Date()), marketEnabled: true },
    include: { country: true },
    orderBy: { countryCode: 'asc' },
  });
  return versions
    .filter(supported)
    .map(({ countryCode, country, currency, timezone, postalCodePattern }) => ({
      country: countryCode,
      name: country.name,
      currency,
      timezone,
      postalCodePattern,
    }));
}

function invalid(path: string, message: string) {
  return new AppException(400, 'VALIDATION_ERROR', message, [{ path, message }]);
}

/** Older clients may omit the country only while there is exactly one choice. */
export async function locationMarket(
  db: Prisma.TransactionClient,
  country?: string,
  currency?: string,
) {
  const choices = await locationCountries(db);
  const choice =
    !country && choices.length === 1 ? choices[0] : choices.find((c) => c.country === country);
  if (!choice) throw invalid('country', 'Choose an enabled salon country');
  if (currency !== undefined && currency !== choice.currency)
    throw invalid('currency', 'Currency does not match the salon country');
  return choice;
}

/** Company registration is independent of where the company operates. */
export async function registrationCountry(db: Prisma.TransactionClient, country?: string) {
  if (!country) return (await locationMarket(db)).country;
  if (!(await db.country.findUnique({ where: { iso2: country } })))
    throw invalid('country', 'Unknown registration country');
  return country;
}

/** Only for new purchases. Existing orders and reservations keep their original terms. */
export async function purchaseMarket(db: Prisma.TransactionClient, locationId: string) {
  const location = await db.location.findUniqueOrThrow({
    where: { id: locationId },
    select: { currency: true, country: true },
  });
  const settings = await countrySettingsAt(db, location.country, new Date());
  if (!settings || !supported(settings) || settings.currency !== location.currency) return null;
  return settings;
}

export async function requirePurchaseMarket(db: Prisma.TransactionClient, locationId: string) {
  const market = await purchaseMarket(db, locationId);
  if (!market) throw new AppException(409, 'MARKET_UNAVAILABLE', 'New purchases are unavailable');
  return market;
}
