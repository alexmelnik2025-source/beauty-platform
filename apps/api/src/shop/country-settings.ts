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
function supportedCurrency(settings: CountrySettings) {
  return settings.currencyPrecision === 2 && CURRENCIES.some((code) => code === settings.currency);
}

async function publishedCountries(
  db: Prisma.TransactionClient,
  where: Prisma.CountrySettingsWhereInput = {},
) {
  const versions = await db.countrySettings.findMany({
    where: { ...publishedAt(new Date()), ...where },
    include: { country: true },
    orderBy: { countryCode: 'asc' },
  });
  return versions.filter(supportedCurrency);
}

/** Where the shared Market works: products for everybody, its sellers and its orders. */
export function enabledMarkets(db: Prisma.TransactionClient) {
  return publishedCountries(db, { marketEnabled: true });
}

type Published = Awaited<ReturnType<typeof publishedCountries>>[number];

const toChoice = ({ countryCode, country, currency, timezone, postalCodePattern }: Published) => ({
  country: countryCode,
  name: country.name,
  currency,
  timezone,
  postalCodePattern,
});

export async function openMarkets(db: Prisma.TransactionClient) {
  return (await enabledMarkets(db)).map(toChoice);
}

/** Before salons could open abroad every client meant Poland, and older ones still do not say so. */
const FIRST_COUNTRY = 'PL';

/** Where a salon may be: the whole EU (owner 01.01.2027), with or without the Market. */
export async function locationCountries(db: Prisma.TransactionClient) {
  const choices = (await publishedCountries(db)).map(toChoice);
  return choices.sort(
    (a, b) => Number(b.country === FIRST_COUNTRY) - Number(a.country === FIRST_COUNTRY),
  );
}

function invalid(path: string, message: string) {
  return new AppException(400, 'VALIDATION_ERROR', message, [{ path, message }]);
}

/** Older clients may omit the country: they mean Poland. */
export async function locationMarket(
  db: Prisma.TransactionClient,
  country = FIRST_COUNTRY,
  currency?: string,
) {
  const choice = (await locationCountries(db)).find((c) => c.country === country);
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

export async function pricingSettings(db: Prisma.TransactionClient, locationId: string) {
  const location = await db.location.findUniqueOrThrow({
    where: { id: locationId },
    select: { currency: true, country: true },
  });
  const settings = await countrySettingsAt(db, location.country, new Date());
  if (!settings || !supportedCurrency(settings) || settings.currency !== location.currency)
    return null;
  return settings;
}

/** Suspension stops new purchases, not maintaining the salon's price list. */
export async function purchaseMarket(db: Prisma.TransactionClient, locationId: string) {
  const settings = await pricingSettings(db, locationId);
  return settings?.marketEnabled ? settings : null;
}

/**
 * The salon's shop for its clients (its page, a booking, pickup and delivery) follows the rules of
 * the Market, so it opens in a country together with it. False only where that has not happened.
 */
export async function clientShopOpened(db: Prisma.TransactionClient, countryCode: string) {
  const opened = await db.countrySettings.count({
    where: { countryCode, marketEnabled: true, validFrom: { lte: new Date() } },
  });
  return opened > 0;
}

export async function salonHasClientShop(db: Prisma.TransactionClient, locationId: string) {
  const { country } = await db.location.findUniqueOrThrow({
    where: { id: locationId },
    select: { country: true },
  });
  return clientShopOpened(db, country);
}

/** "W Markecie dla wszystkich" can be chosen only where the Market works. */
export async function requireMarketCountry(db: Prisma.TransactionClient, countryCode: string) {
  if (!(await clientShopOpened(db, countryCode)))
    throw new AppException(409, 'MARKET_UNAVAILABLE', 'The Market is not open in this country');
}

/**
 * Selling at the salon itself, at a visit or without one. It needs no Market, but while the
 * platform has suspended one in this country, nothing new is sold here either.
 */
export async function salonSaleMarket(db: Prisma.TransactionClient, locationId: string) {
  const settings = await pricingSettings(db, locationId);
  if (!settings || settings.marketEnabled) return settings;
  return (await clientShopOpened(db, settings.countryCode)) ? null : settings;
}

type ProductMarket = { country: string | null; currency: string | null };

export function matchesMarket(product: ProductMarket, market: CountrySettings) {
  return product.country === market.countryCode && product.currency === market.currency;
}

export function requireMatchingMarket(product: ProductMarket, market: CountrySettings) {
  if (!matchesMarket(product, market))
    throw new AppException(409, 'MARKET_UNAVAILABLE', 'Product market does not match the salon');
}

/** Price, compare-at price and purchase cost always share the same unit. Never relabel an old price. */
export async function productMarket(
  db: Prisma.TransactionClient,
  locationId: string,
  existing?: ProductMarket | null,
  sourceCurrency?: string,
) {
  const settings = await pricingSettings(db, locationId);
  if (!settings || (sourceCurrency !== undefined && sourceCurrency !== settings.currency))
    throw new AppException(409, 'MARKET_UNAVAILABLE', 'Product pricing is unavailable');
  if (existing) requireMatchingMarket(existing, settings);
  return { country: settings.countryCode, currency: settings.currency };
}

function required(market: CountrySettings | null) {
  if (!market) throw new AppException(409, 'MARKET_UNAVAILABLE', 'New purchases are unavailable');
  return market;
}

export async function requirePurchaseMarket(db: Prisma.TransactionClient, locationId: string) {
  return required(await purchaseMarket(db, locationId));
}

export async function requireSalonSaleMarket(db: Prisma.TransactionClient, locationId: string) {
  return required(await salonSaleMarket(db, locationId));
}

/** "TX": every address in the USA has its state, no other address does. */
export function salonState(country: string, state: string | null | undefined): string | null {
  if (country !== 'US') return null;
  if (!state) throw invalid('state', 'Choose the state');
  return state;
}
