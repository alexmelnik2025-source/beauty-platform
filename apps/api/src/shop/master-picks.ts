import { hashToken } from '../common/crypto';
import { notFound } from '../common/app-exception';
import type { Prisma, Recommendation, RecommendationItem } from '../generated/prisma/client';
import { lotPlanner } from './cosmetic-stock';
import { enabledMarkets } from './country-settings';
import { offerWhere } from './offer-visibility';
import { heldQuantities } from './put-aside';

type Db = Prisma.TransactionClient;
export const MASTER_PICKS = 'master_picks';

// The appointment belongs to a salon customer. A verified account may be created
// later, but reassigning the customer, email or specialist must never transfer a pick.
export function matchesRecipient(
  rec: Recommendation,
  customerId: string,
  staffId: string,
  recipientHash: string,
) {
  return (
    rec.customerId === customerId && rec.staffId === staffId && rec.recipientHash === recipientHash
  );
}

export async function pickContext(db: Db, where: Prisma.AppointmentWhereInput) {
  const visit = await db.appointment.findFirst({
    where: {
      AND: [
        where,
        {
          status: 'completed',
          endAt: { lte: new Date() },
          customer: { anonymizedAt: null, email: { not: null } },
          location: {
            onlineBookingEnabled: true,
            shopPaused: false,
            shopFulfillment: { has: 'pickup_at_salon' },
          },
        },
      ],
    },
    select: {
      id: true,
      locationId: true,
      staffId: true,
      locale: true,
      staff: { select: { displayName: true } },
      location: {
        select: { country: true, currency: true, name: true, slug: true, organizationId: true },
      },
      customer: { select: { id: true, email: true, organizationId: true } },
      recommendation: { include: { items: true } },
    },
  });
  const customer = visit?.customer;
  if (!visit || !customer?.email || customer.organizationId !== visit.location.organizationId)
    return null;
  const email = customer.email;
  const recipientHash = hashToken(email);
  const rec = visit.recommendation;
  if (rec && !matchesRecipient(rec, customer.id, visit.staffId, recipientHash)) return null;
  const [markets, person] = await Promise.all([
    enabledMarkets(db),
    db.person.findUnique({
      where: { email },
      select: { market: { select: { country: true } }, receiveVisitSummary: true },
    }),
  ]);
  const country =
    person?.market?.country ?? (markets.length === 1 ? markets[0]?.countryCode : undefined);
  const market = markets.find((m) => m.countryCode === country);
  if (
    !market ||
    market.countryCode !== 'PL' ||
    visit.location.country !== market.countryCode ||
    visit.location.currency !== market.currency
  )
    return null;
  return {
    visit,
    market,
    email,
    recipientHash,
    customerId: customer.id,
    allowSummary: person?.receiveVisitSummary !== false,
  };
}

type Context = NonNullable<Awaited<ReturnType<typeof pickContext>>>;

export async function mayNotify(db: Db, ctx: Context) {
  if (!ctx.allowSummary) return false;
  const latest = await db.consentRecord.findFirst({
    where: { customerId: ctx.customerId, type: 'marketing' },
    orderBy: [{ createdAt: 'desc' }, { granted: 'asc' }],
    select: { granted: true },
  });
  return latest?.granted === true;
}

type Offer = {
  marketOfferId: string;
  sellerOffer: { sellerId: string; variantId: string | null } | null;
};

export function matchesPick(item: RecommendationItem, offer: Offer) {
  return (
    item.marketOfferId === offer.marketOfferId &&
    item.sellerId === offer.sellerOffer?.sellerId &&
    item.variantId === offer.sellerOffer.variantId
  );
}

// Always apply the same Market rules as a direct card link, including to comparisons.
async function offers(db: Db, ctx: Context, filter: Prisma.ProductWhereInput) {
  const rows = await db.product.findMany({
    where: {
      AND: [
        offerWhere({ country: ctx.market.countryCode, currency: ctx.market.currency }, 'market'),
        filter,
        {
          location: { shopPaused: false, shopFulfillment: { has: 'pickup_at_salon' } },
        },
      ],
    },
    select: {
      id: true,
      marketOfferId: true,
      name: true,
      variantLabel: true,
      priceGrosze: true,
      stockQuantity: true,
      location: { select: { name: true, city: true } },
      sellerOffer: {
        select: {
          sellerId: true,
          variantId: true,
          sellerLocation: { select: { seller: { select: { name: true } } } },
        },
      },
    },
    orderBy: [{ priceGrosze: 'asc' }, { id: 'asc' }],
  });
  const held = await heldQuantities(
    db,
    rows.map((p) => p.id),
  );
  const available = rows.filter(
    (p) => p.stockQuantity === null || p.stockQuantity > (held.get(p.id) ?? 0),
  );
  if (!ctx.market.requireMarketCosmetics || !available.length) return available;
  // As in the basket, at least one piece must be sellable. A pick reserves no stock.
  const plan = await lotPlanner(
    db,
    available.map((p) => p.id),
    ctx.market,
  );
  return available.filter((p) => plan(p.id, 1) !== null);
}

export function salonOffers(db: Db, ctx: Context, ids?: string[]) {
  return offers(db, ctx, {
    locationId: ctx.visit.locationId,
    ...(ids && { marketOfferId: { in: ids } }),
  });
}

type Row = Awaited<ReturnType<typeof offers>>[number];

function price(p: Row) {
  return {
    seller: p.sellerOffer!.sellerLocation.seller.name,
    salon: p.location.name,
    city: p.location.city,
    priceGrosze: p.priceGrosze,
  };
}

export function pickView(p: Row) {
  return {
    ...price(p),
    marketOfferId: p.marketOfferId,
    name: p.name,
    variantLabel: p.variantLabel,
  };
}

export async function currentPicks(db: Db, ctx: Context) {
  const items = ctx.visit.recommendation?.items ?? [];
  const rows = await salonOffers(
    db,
    ctx,
    items.map((i) => i.marketOfferId),
  );
  return rows.filter((p) => items.some((item) => matchesPick(item, p)));
}

export async function clientPicks(db: Db, id: string, email: string) {
  const ctx = await pickContext(db, { id, customer: { email }, recommendation: { isNot: null } });
  if (!ctx?.visit.recommendation) return { selection: null };
  const rows = await currentPicks(db, ctx);
  if (!rows.length) return { selection: null };
  const others = await offers(db, ctx, {
    locationId: { not: ctx.visit.locationId },
    sellerOffer: { variantId: { in: rows.map((p) => p.sellerOffer!.variantId!) } },
  });
  return {
    selection: {
      id: ctx.visit.recommendation.id,
      staff: ctx.visit.staff.displayName,
      slug: ctx.visit.location.slug,
      country: ctx.market.countryCode,
      currency: ctx.market.currency,
      items: rows.map((p) => ({
        ...pickView(p),
        comparisons: others
          .filter((o) => o.sellerOffer?.variantId === p.sellerOffer?.variantId)
          .map(price),
      })),
    },
  };
}

// Called after the checkout locks and reloads the published Market products.
// Only the server-side offer determines which seller gets attribution.
export async function checkPicks(
  db: Db,
  locationId: string,
  email: string,
  recommendationId: string,
  products: Offer[],
) {
  const ctx = await pickContext(db, {
    locationId,
    customer: { email },
    recommendation: { id: recommendationId },
  });
  const rec = ctx?.visit.recommendation;
  if (!rec || !products.every((p) => rec.items.some((item) => matchesPick(item, p))))
    throw notFound('Recommendation');
}
