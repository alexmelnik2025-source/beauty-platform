import { channelOpen } from '../common/platform-access';
import { AppException } from '../common/app-exception';
import { hashToken } from '../common/crypto';
import { sameText } from '../common/same-text';
import type { Prisma } from '../generated/prisma/client';
import { openMarkets } from './country-settings';

type Market = { country: string; currency: string };
export type BuyerMarket = { country?: string; token?: string };

/** A12 stores the same country for an address and for a manual choice. */
export async function buyerMarket(db: Prisma.TransactionClient, { country, token }: BuyerMarket) {
  const [markets, session] = await Promise.all([
    openMarkets(db),
    token
      ? db.clientSession.findUnique({
          where: { tokenHash: hashToken(token), expiresAt: { gt: new Date() } },
          select: { person: { select: { market: { select: { country: true } } } } },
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
  return selected ? markets.find((m) => m.country === selected) : markets[0];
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
