import { hashToken } from '../common/crypto';
import type { Prisma } from '../generated/prisma/client';
import { offerFields, offerItem, purchaseHistory } from './market-home';
import { matchesPick, matchesRecipient } from './master-picks';
import { COSMETICS_LIMIT, type CosmeticsQuery, type MyCosmetics } from './my-cosmetics.schemas';
import { availableOffers, buyerContext, pickupWhere } from './offer-visibility';

type Db = Prisma.TransactionClient;
const productFields = {
  ...offerFields,
  location: { select: { slug: true, name: true, city: true, timezone: true } },
  // A salon's own product has no Market card.
  catalogProduct: { select: { id: true, brand: true, photo: { select: { id: true } } } },
} satisfies Prisma.ProductSelect;
type Row = Prisma.ProductGetPayload<{ select: typeof productFields }>;

/** One line per product, the latest; the list is already newest first. */
function latest<T extends { productId: string }>(rows: T[]) {
  const seen = new Set<string>();
  return rows
    .filter(({ productId }) => !seen.has(productId) && seen.add(productId))
    .slice(0, COSMETICS_LIMIT);
}

/**
 * "Moje kosmetyki": what was used at the client's visits, what a specialist recommended and what
 * they bought, each on its own. Nothing is picked automatically.
 */
export async function myCosmetics(
  db: Db,
  query: CosmeticsQuery,
  token?: string,
): Promise<MyCosmetics> {
  const { client, market } = await buyerContext(db, { country: query.country, token });
  if (!client) return { used: [], recommended: [], bought: [], reminders: false };
  const { email } = client;
  const { buyAgainReminders } = await db.person.findUniqueOrThrow({
    where: { id: client.id },
    select: { buyAgainReminders: true },
  });
  const visits = await db.appointment.findMany({
    where: {
      customer: { email, anonymizedAt: null },
      status: 'completed',
      endAt: { lte: new Date() },
      OR: [{ usedProducts: { some: {} } }, { recommendation: { isNot: null } }],
    },
    select: {
      id: true,
      startAt: true,
      locationId: true,
      customerId: true,
      staffId: true,
      staff: { select: { displayName: true } },
      customer: { select: { organizationId: true } },
      location: { select: { organizationId: true } },
      usedProducts: { select: { product: { select: productFields } } },
      recommendation: { include: { items: true } },
    },
    orderBy: [{ startAt: 'desc' }, { id: 'desc' }],
  });
  const mine = visits.filter((v) => v.customer?.organizationId === v.location.organizationId);
  const line = (v: (typeof mine)[number], p: Row) => ({
    productId: p.id,
    appointmentId: v.id,
    staff: v.staff.displayName,
    at: v.startAt,
    product: p,
  });
  const used = latest(
    mine.flatMap((v) =>
      v.usedProducts
        .filter(({ product }) => product.locationId === v.locationId)
        .map(({ product }) => line(v, product)),
    ),
  );

  // Match the immutable recipient, specialist, seller and variant, as on the visit page.
  const picks = mine.filter(
    (v) =>
      v.recommendation &&
      v.customerId &&
      matchesRecipient(v.recommendation, v.customerId, v.staffId, hashToken(email)),
  );
  const purchases = latest(await purchaseHistory(db, client));
  const rows = await db.product.findMany({
    where: {
      OR: [
        {
          marketOfferId: {
            in: picks.flatMap((v) => v.recommendation!.items.map((i) => i.marketOfferId)),
          },
        },
        { id: { in: purchases.map((p) => p.productId) } },
      ],
    },
    select: productFields,
    orderBy: [{ priceGrosze: 'asc' }, { id: 'asc' }],
  });
  const recommended = latest(
    picks.flatMap((v) =>
      rows
        .filter(
          (p) =>
            p.locationId === v.locationId &&
            v.recommendation!.items.some((item) => matchesPick(item, p)),
        )
        .map((p) => line(v, p)),
    ),
  );
  const byId = new Map(rows.map((p) => [p.id, p]));
  const bought = purchases.flatMap((purchase) => {
    const product = byId.get(purchase.productId);
    return product?.locationId === purchase.locationId ? [{ ...purchase, product }] : [];
  });

  const ids = [...used, ...recommended, ...bought].map((l) => l.productId);
  const onSale = market
    ? await availableOffers(
        db,
        market,
        await db.product.findMany({
          where: { AND: [pickupWhere(market), { id: { in: ids } }] },
          select: offerFields,
        }),
      )
    : [];
  const offers = new Map(onSale.map((p) => [p.id, offerItem(p)]));
  const view = ({ product: p, at }: { product: Row; at: Date }) => {
    const { timezone, ...salon } = p.location;
    return {
      name: p.name,
      brand: p.catalogProduct?.brand ?? null,
      variantLabel: p.variantLabel,
      photoId: p.variantPhotoId ?? p.catalogProduct?.photo?.id ?? null,
      salon,
      at: at.toISOString(),
      timezone,
      offer: offers.get(p.id) ?? null,
    };
  };
  const visitView = (l: (typeof used)[number]) => ({
    ...view(l),
    appointmentId: l.appointmentId,
    staff: l.staff,
  });
  return {
    used: used.map(visitView),
    recommended: recommended.map(visitView),
    bought: bought.map(view),
    reminders: buyAgainReminders,
  };
}
