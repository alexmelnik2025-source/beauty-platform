import { channelOpen } from '../common/platform-access';
import { AppException } from '../common/app-exception';
import { hashToken } from '../common/crypto';
import { sameText } from '../common/same-text';
import type { CountrySettings, Prisma } from '../generated/prisma/client';
import { lotPlanner } from './cosmetic-stock';
import { enabledMarkets } from './country-settings';
import { heldQuantities } from './put-aside';

type Market = { country: string; currency: string };
export type BuyerMarket = { country?: string; token?: string };

/** A12 stores the same country for an address and for a manual choice. */
export async function buyerContext(db: Prisma.TransactionClient, { country, token }: BuyerMarket) {
  const [markets, session] = await Promise.all([
    enabledMarkets(db),
    token
      ? db.clientSession.findUnique({
          where: { tokenHash: hashToken(token), expiresAt: { gt: new Date() } },
          select: {
            person: {
              select: { id: true, email: true, market: { select: { country: true, city: true } } },
            },
          },
        })
      : null,
  ]);
  const saved = session?.person.market?.country;
  const selected = saved ?? country;
  // Older clients may omit the country only while there is one possible market.
  if ((saved && country && country !== saved) || (!selected && markets.length > 1)) {
    const message = 'Confirm the Market country';
    throw new AppException(400, 'VALIDATION_ERROR', message, [{ path: 'country', message }]);
  }
  const market = selected ? markets.find((m) => m.countryCode === selected) : markets[0];
  return { market, client: session?.person };
}

export async function buyerMarket(db: Prisma.TransactionClient, buyer: BuyerMarket) {
  const { market } = await buyerContext(db, buyer);
  return market && { country: market.countryCode, currency: market.currency };
}

/** The warehouse and pickup point both use the offer's location. Never infer country from currency. */
export function offerWhere(
  market: Market | undefined,
  channel: 'salon' | 'market',
  city?: string,
): Prisma.ProductWhereInput {
  if (!market) return { id: { in: [] } };
  const { country, currency } = market;
  const salon: Prisma.ProductWhereInput = {
    active: true,
    status: 'active',
    inSalonShop: true,
    country,
    currency,
    location: {
      onlineBookingEnabled: true,
      ...(channel === 'market' ? channelOpen('market') : {}),
      country,
      currency,
      ...(city ? { city: sameText(city) } : {}),
    },
  };
  if (channel === 'salon') return salon;
  return {
    ...salon,
    inMarketplace: true,
    catalogProductId: { not: null },
    // A07 identifies the actual seller even when several sellers share a location.
    sellerOffer: {
      variantId: { not: null },
      sellerLocation: {
        seller: {
          status: 'verified',
          profile: { isNot: null },
          countries: { some: { countryCode: country } },
        },
      },
    },
  };
}

export function pickupWhere(market: CountrySettings): Prisma.ProductWhereInput {
  return {
    AND: [
      offerWhere({ country: market.countryCode, currency: market.currency }, 'market'),
      { OR: [{ stockQuantity: null }, { stockQuantity: { gt: 0 } }] },
      { location: { shopPaused: false, shopFulfillment: { has: 'pickup_at_salon' } } },
    ],
  };
}

export async function availableOffers<T extends { id: string; stockQuantity: number | null }>(
  db: Prisma.TransactionClient,
  market: CountrySettings,
  rows: T[],
) {
  const held = await heldQuantities(
    db,
    rows.map((p) => p.id),
  );
  const available = rows.filter(
    (p) => p.stockQuantity === null || p.stockQuantity > (held.get(p.id) ?? 0),
  );
  if (!market.requireMarketCosmetics || !available.length) return available;
  // As in the basket, at least one piece must be sellable. Reading reserves no stock.
  const plan = await lotPlanner(
    db,
    available.map((p) => p.id),
    market,
  );
  return available.filter((p) => plan(p.id, 1) !== null);
}
