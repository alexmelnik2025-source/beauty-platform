import type { CountrySettings, LotAllocation, Prisma, ShopOrder } from '../generated/prisma/client';
import { complianceConflict, complianceStatus, offerDetails } from './cosmetics';
import { submitCosmetic } from './cosmetics.schemas';
import { countrySettingsAt } from './country-settings';
import { pricePer100 } from './unit-price';
import type { PublicShopProductResponse } from './shop.schemas';
import { sortBalances } from './stock-lots';

type Tx = Prisma.TransactionClient;
export type Plan = {
  parts: { complianceId: string; quantity: number }[];
  remaining: Prisma.StockBalanceCreateManyInput[];
};
type Allocation = { order: ShopOrder; orderItemId: string };

const stocked = {
  ...offerDetails,
  product: {
    select: {
      ...offerDetails.product.select,
      stockBalances: { include: { lot: true }, orderBy: { lotId: 'asc' } },
    },
  },
  cosmeticChecks: true,
} satisfies Prisma.SellerOfferInclude;

/** Only active holds count. When filling an order, exclude its own line. */
export async function heldByLot(tx: Tx, productIds: string[], exceptOrderItemId?: string) {
  const held = await tx.$queryRaw<{ product_id: string; lot_id: string; held: bigint }[]>`
    SELECT h.product_id,c.lot_id,sum(a.quantity) AS held FROM stock_hold h
    JOIN lot_allocation a ON
      (h.source='order' AND h.source_id=a.order_item_id
        AND a.order_item_id IS DISTINCT FROM ${exceptOrderItemId ?? null}::uuid)
      OR (h.source='visit' AND h.source_id=a.reservation_id)
    JOIN cosmetic_compliance c ON c.id=a.compliance_id
    WHERE h.product_id=ANY(${productIds}::uuid[])
    GROUP BY h.product_id,c.lot_id`;
  const holds = new Map(held.map((row) => [row.product_id + row.lot_id, Number(row.held)]));
  return (productId: string, lotId: string) => holds.get(productId + lotId) ?? 0;
}

/** The offers with their LOTs and what other orders and visits hold of each LOT, all products at once. */
async function readOffers(tx: Tx, productIds: string[], exceptOrderItemId?: string) {
  const offers = await tx.sellerOffer.findMany({
    where: { legacyProductId: { in: productIds } },
    include: stocked,
  });
  const held = await heldByLot(tx, productIds, exceptOrderItemId);
  return new Map(
    offers.map((offer) => [
      offer.legacyProductId,
      {
        ...offer,
        balances: sortBalances(offer.product.stockBalances, offer),
        heldOf: (lotId: string) => held(offer.legacyProductId, lotId),
      },
    ]),
  );
}
type StockedOffer = Awaited<ReturnType<typeof readOffers>> extends Map<string, infer O> ? O : never;

/**
 * A10 counts pieces once across all channels.
 * Subdivide those holds by LOT, without reserving them a second time.
 * undefined = no cosmetic offer, null = no approved allocation.
 */
function planLots(
  offer: StockedOffer | undefined,
  quantity: number,
  market: CountrySettings,
  allocation?: Allocation,
  assigned: LotAllocation[] = [],
): Plan | null | undefined {
  if (!offer) return null;
  const category = offer.product.catalogProduct?.category;
  if (!offer.cosmeticChecks.length && (category === 'tools' || category === 'accessories'))
    return undefined;
  if (!offer.variantId || !offer.cosmeticChecks.length) return null;
  const order = allocation?.order;
  // A courier delivery records the departure already checked at shipment.
  const dispatched = order?.status === 'shipped';

  if (
    !dispatched &&
    (!market.marketEnabled ||
      (order &&
        (order.country !== market.countryCode ||
          order.destinationCountry !== market.countryCode ||
          order.originCountry !== market.countryCode ||
          order.currency !== market.currency ||
          order.shippingCurrency !== market.currency)))
  )
    return null;

  const fixed = new Map(assigned.map((a) => [a.complianceId, a.quantity]));
  const now = new Date();
  const checks = new Map(
    offer.cosmeticChecks
      .filter((c) => c.sellerId === offer.sellerId && c.countryCode === market.countryCode)
      .map((c) => [c.lotId, c]),
  );
  const plan: Plan = { parts: [], remaining: [] };
  let needed = quantity;
  for (const { lot, quantity: count } of offer.balances) {
    if (!lot) continue;
    const check = checks.get(lot.id);
    let take = 0;
    if (
      check &&
      needed &&
      (dispatched || complianceStatus(check, lot, offer, market, now) === 'approved')
    ) {
      const free = Math.max(0, count - offer.heldOf(lot.id));
      take = allocation ? (fixed.get(check.id) ?? 0) : Math.min(free, needed);
      if (take > free || take > needed) return null;
      if (take) {
        plan.parts.push({ complianceId: check.id, quantity: take });
        needed -= take;
      }
    }
    if (count > take)
      plan.remaining.push({
        productId: offer.legacyProductId,
        warehouseId: offer.locationId,
        lotId: lot.id,
        quantity: count - take,
      });
  }
  return needed ? null : plan;
}

/**
 * Which LOTs a new Market order of these products would take. Locks nothing: an order may use the
 * plan only if its caller locked the products and their LOTs before asking.
 */
export async function lotPlanner(tx: Tx, productIds: string[], market: CountrySettings) {
  const offers = await readOffers(tx, productIds);
  return (productId: string, quantity: number) => planLots(offers.get(productId), quantity, market);
}

type PublicOffer = PublicShopProductResponse['offers'][number];

/** Use the same seller, variant, label dates and unreserved LOT as a one-piece purchase. */
export async function addVerifiedLabels(tx: Tx, country: string, rows: PublicOffer[]) {
  const market = await countrySettingsAt(tx, country, new Date());
  if (!market?.marketEnabled) return;
  const offers = await readOffers(
    tx,
    rows.map((row) => row.productId),
  );
  for (const row of rows) {
    const offer = offers.get(row.productId);
    if (!offer) continue;
    const id = planLots(offer, 1, market)?.parts[0]?.complianceId;
    if (!id) continue;
    const check = offer.cosmeticChecks.find((c) => c.id === id);
    const lot = offer.balances.find((b) => b.lotId === check?.lotId)?.lot;
    if (!check || !lot?.manufacturer.trim()) continue;
    const { inci, mandatory, responsiblePersonEU } = submitCosmetic.shape.dossier.parse(
      check.dossier,
    );
    const per100 = pricePer100(row.priceGrosze, mandatory.nominalContent);
    row.cosmeticLabel = {
      inci,
      warnings: mandatory.warnings,
      instructions: mandatory.instructions,
      manufacturer: lot.manufacturer.trim(),
      responsiblePersonEU,
      ...(per100 && { per100 }),
    };
  }
}

/** Caller holds the Product lock. */
export async function requireLots(
  tx: Tx,
  productId: string,
  quantity: number,
  market: CountrySettings,
  allocation?: Allocation,
) {
  const orderItemId = allocation?.orderItemId;
  const assigned = orderItemId
    ? await tx.lotAllocation.findMany({ where: { orderItemId } })
    : undefined;
  // An order sent before activation cannot acquire a LOT retroactively.
  if (allocation?.order.status === 'shipped' && !assigned?.length) return undefined;
  await tx.$queryRaw`SELECT l.id FROM stock_balance b JOIN lot l ON l.id=b.lot_id
    WHERE b.product_id=${productId}::uuid ORDER BY l.id FOR SHARE OF l`;
  const offer = (await readOffers(tx, [productId], orderItemId)).get(productId);
  const plan = planLots(offer, quantity, market, allocation, assigned);
  if (plan === null) throw complianceConflict();
  return plan;
}

// A09 resets all identified balances on a legacy stock decrease. For a known sale,
// return only the untouched pieces to their original LOTs in that same transaction.
export async function restoreRemainingLots(tx: Tx, productId: string, plan: Plan | undefined) {
  if (!plan?.remaining.length) return;
  const identified = plan.remaining.reduce((total, row) => total + row.quantity, 0);
  await tx.stockBalance.updateMany({
    where: { productId, lotId: null },
    data: { quantity: { decrement: identified } },
  });
  await tx.stockBalance.createMany({ data: plan.remaining });
}
