import { hashToken } from '../common/crypto';
import { distanceKm } from '../common/distance';
import { sameText } from '../common/same-text';
import type { CountrySettings, Prisma } from '../generated/prisma/client';
import { HOME_LIMIT, type HomeQuery, type MarketHome } from './market-home.schemas';
import { matchesPick } from './master-picks';
import { availableOffers, buyerContext, pickupWhere } from './offer-visibility';
import { owned } from './shipping.service';

type Db = Prisma.TransactionClient;
type Client = { id: string; email: string };
export const offerFields = {
  id: true,
  locationId: true,
  marketOfferId: true,
  name: true,
  variantLabel: true,
  variantPhotoId: true,
  priceGrosze: true,
  currency: true,
  stockQuantity: true,
  catalogProduct: { select: { id: true, brand: true, photo: { select: { id: true } } } },
  sellerOffer: { select: { sellerId: true, variantId: true } },
  location: { select: { slug: true, name: true, city: true } },
} satisfies Prisma.ProductSelect;
type Offer = Prisma.ProductGetPayload<{ select: typeof offerFields }>;

export function offerItem(p: Offer) {
  return {
    productId: p.id,
    marketOfferId: p.marketOfferId,
    catalogProductId: p.catalogProduct!.id,
    name: p.name,
    brand: p.catalogProduct!.brand,
    variantLabel: p.variantLabel,
    photoId: p.variantPhotoId ?? p.catalogProduct!.photo?.id ?? null,
    priceGrosze: p.priceGrosze,
    currency: p.currency!,
    salon: p.location,
  };
}

// Read stock and approved lots in batches. A fully reserved first page must not hide a
// later product or cause a later visit to win over an earlier one.
async function salonItems(
  db: Db,
  market: CountrySettings,
  rankedIds: string[],
  scope: 'visit' | 'nearby',
) {
  const result: Offer[] = [];
  const batchSize = 12;
  for (let i = 0; i < rankedIds.length; i += batchSize) {
    const ids = rankedIds.slice(i, i + batchSize);
    const bySalon = new Map(ids.map((id) => [id, [] as Offer[]]));
    let pending = ids;
    for (let skip = 0; pending.length; skip += HOME_LIMIT) {
      const salons = await db.location.findMany({
        where: { id: { in: pending } },
        select: {
          id: true,
          products: {
            where: pickupWhere(market),
            select: offerFields,
            orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
            skip,
            take: HOME_LIMIT,
          },
        },
      });
      const available = await availableOffers(
        db,
        market,
        salons.flatMap((s) => s.products),
      );
      for (const row of available) bySalon.get(row.locationId)!.push(row);
      pending = salons
        .filter((s) => s.products.length === HOME_LIMIT && bySalon.get(s.id)!.length < HOME_LIMIT)
        .map((s) => s.id);
    }
    for (const rows of bySalon.values()) {
      result.push(...rows);
      if (result.length >= HOME_LIMIT || (scope === 'visit' && result.length))
        return result.slice(0, HOME_LIMIT);
    }
  }
  return result;
}

const visitFields = {
  id: true,
  startAt: true,
  locationId: true,
  location: { select: { timezone: true, organizationId: true } },
  customer: { select: { organizationId: true } },
} satisfies Prisma.AppointmentSelect;
function visitInfo(v: Prisma.AppointmentGetPayload<{ select: typeof visitFields }>) {
  return { appointmentId: v.id, startAt: v.startAt.toISOString(), timezone: v.location.timezone };
}

async function personal(db: Db, market: CountrySettings, client: Client): Promise<MarketHome> {
  const now = new Date();
  const customer = { email: client.email, anonymizedAt: null };
  const visible = pickupWhere(market);
  const visits = await db.appointment.findMany({
    where: {
      customer,
      location: { products: { some: visible } },
      OR: [
        { status: 'confirmed', startAt: { gt: now } },
        {
          status: 'completed',
          endAt: { lte: now },
          recommendation: { recipientHash: hashToken(client.email) },
        },
      ],
    },
    select: {
      ...visitFields,
      status: true,
      customerId: true,
      staffId: true,
      staff: { select: { displayName: true } },
      recommendation: { include: { items: true } },
    },
    orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
  });
  const mine = visits.filter((v) => v.customer?.organizationId === v.location.organizationId);
  const upcoming = mine.filter((v) => v.status === 'confirmed');
  const next = await salonItems(
    db,
    market,
    [...new Set(upcoming.map((v) => v.locationId))],
    'visit',
  );
  const visit = upcoming.find((v) => v.locationId === next[0]?.locationId);
  const home: MarketHome = {};
  if (visit) home.nextVisit = { ...visitInfo(visit), items: next.map(offerItem) };

  // Match the immutable recipient, specialist, seller and variant, as on the visit page.
  const picks = mine
    .filter(
      (v) =>
        v.status === 'completed' &&
        v.recommendation?.customerId === v.customerId &&
        v.recommendation?.staffId === v.staffId,
    )
    .reverse();
  const purchases = await purchaseHistory(db, client);
  const offerIds = picks.flatMap((v) => v.recommendation!.items.map((i) => i.marketOfferId));
  if (!offerIds.length && !purchases.length) return home;
  const rows = await db.product.findMany({
    where: {
      AND: [
        visible,
        {
          OR: [
            { marketOfferId: { in: offerIds } },
            { id: { in: purchases.map((p) => p.productId) } },
          ],
        },
      ],
    },
    select: offerFields,
  });
  const current = await availableOffers(db, market, rows);
  const byOffer = new Map(current.map((p) => [p.marketOfferId, p]));
  for (const v of picks) {
    const rec = v.recommendation!;
    const items = rec.items.flatMap((i) => {
      const p = byOffer.get(i.marketOfferId);
      return p && p.locationId === v.locationId && matchesPick(i, p) ? [offerItem(p)] : [];
    });
    if (!items.length) continue;
    items.sort((a, b) => a.priceGrosze - b.priceGrosze || a.productId.localeCompare(b.productId));
    home.masterPicks = {
      ...visitInfo(v),
      recommendationId: rec.id,
      staff: v.staff.displayName,
      items: items.slice(0, HOME_LIMIT),
    };
    break;
  }
  const byProduct = new Map(current.map((p) => [p.id, p]));
  const again = purchases.flatMap(({ productId, locationId }) => {
    const p = byProduct.get(productId);
    return p && p.locationId === locationId ? [offerItem(p)] : [];
  });
  if (again.length) home.buyAgain = again.slice(0, HOME_LIMIT);
  return home;
}

export async function purchaseHistory(db: Db, client: Client) {
  const customer = { email: client.email, anonymizedAt: null };
  const orders = await db.shopOrderItem.findMany({
    where: {
      order: { ...owned(client.id, client.email), status: 'delivered' },
      productId: { not: null },
    },
    select: {
      productId: true,
      order: { select: { locationId: true, deliveredAt: true, createdAt: true } },
    },
  });
  const source = {
    select: { locationId: true, customer: { select: { organizationId: true } } },
  } as const;
  const sales = await db.productSale.findMany({
    where: {
      productId: { not: null },
      OR: [
        { appointment: { customer, status: 'completed' } },
        { counterSale: { customer, cancelledAt: null } },
      ],
    },
    select: {
      productId: true,
      locationId: true,
      createdAt: true,
      location: { select: { organizationId: true } },
      appointment: source,
      counterSale: source,
    },
  });
  const history = [
    ...orders.map(({ productId, order }) => ({
      productId: productId!,
      locationId: order.locationId,
      at: order.deliveredAt ?? order.createdAt,
    })),
    ...sales.flatMap((s) => {
      const sale = s.appointment ?? s.counterSale;
      if (
        sale?.locationId !== s.locationId ||
        sale.customer?.organizationId !== s.location.organizationId
      )
        return [];
      return [{ productId: s.productId!, locationId: s.locationId, at: s.createdAt }];
    }),
  ].sort((a, b) => +b.at - +a.at || a.productId.localeCompare(b.productId));
  const seen = new Set<string>();
  return history.filter(({ productId }) => {
    if (seen.has(productId)) return false;
    seen.add(productId);
    return true;
  });
}

/** All blocks share one snapshot, including the session, current prices and stock holds. */
export async function marketHome(db: Db, query: HomeQuery, token?: string): Promise<MarketHome> {
  const { client, market } = await buyerContext(db, { country: query.country, token });
  if (market?.countryCode !== 'PL') return {};
  const home = client ? await personal(db, market, client) : {};
  const { near } = query;
  const city = query.city ?? (near ? undefined : client?.market?.city);
  if (!near && !city) return home;
  const salons = await db.location.findMany({
    where: {
      products: { some: pickupWhere(market) },
      ...(city && { city: sameText(city) }),
      ...(near && { latitude: { not: null }, longitude: { not: null } }),
    },
    select: { id: true, latitude: true, longitude: true },
    orderBy: { id: 'asc' },
  });
  const ranked = salons
    .map((s) => ({
      id: s.id,
      km: near ? distanceKm(near, { latitude: s.latitude!, longitude: s.longitude! }) : null,
    }))
    .sort((a, b) => (a.km ?? 0) - (b.km ?? 0));
  const distances = new Map(ranked.map((s) => [s.id, s.km]));
  const nearby = await salonItems(db, market, [...distances.keys()], 'nearby');
  if (nearby.length)
    home.nearby = nearby.map((p) => ({
      ...offerItem(p),
      distanceKm: distances.get(p.locationId) ?? null,
    }));
  return home;
}
