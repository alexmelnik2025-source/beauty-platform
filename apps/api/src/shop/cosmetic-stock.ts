import type { CountrySettings, Prisma, ShopOrder } from '../generated/prisma/client';
import { complianceConflict, complianceStatus, offerDetails } from './cosmetics';
import { purchaseMarket } from './country-settings';

type Tx = Prisma.TransactionClient;
type Plan = {
  parts: { complianceId: string; quantity: number }[];
  remaining: Prisma.StockBalanceCreateManyInput[];
};
type Source = { reservationId: string } | { orderItemId: string };
type Context = {
  market?: CountrySettings;
  source?: Source;
  order?: ShopOrder;
};

/**
 * Caller holds the Product lock. A10 counts pieces once across all channels.
 * Subdivide those holds by LOT, without reserving them a second time.
 * undefined = no cosmetic offer, null = no approved allocation.
 */
export async function planLots(
  tx: Tx,
  productId: string,
  quantity: number,
  context: Context,
): Promise<Plan | null | undefined> {
  const offer = await tx.sellerOffer.findUnique({
    where: { legacyProductId: productId },
    include: { ...offerDetails, cosmeticChecks: true },
  });
  // Legacy salon-only products have no A07 offer. A detached offer, on the
  // other hand, must not become saleable merely because it lost its variant.
  if (!offer) return undefined;
  const category = offer.product.catalogProduct?.category;
  if (!offer.cosmeticChecks.length && (category === 'tools' || category === 'accessories'))
    return undefined;
  if (!offer.variantId || !offer.cosmeticChecks.length) return null;
  const { order, source } = context;
  // A courier delivery records the departure already checked at shipment.
  const dispatched = order?.status === 'shipped';
  const market = context.market ?? (await purchaseMarket(tx, offer.locationId));
  if (
    !dispatched &&
    (!market ||
      (order &&
        (order.country !== market.countryCode ||
          order.destinationCountry !== market.countryCode ||
          order.originCountry !== market.countryCode ||
          order.currency !== market.currency ||
          order.shippingCurrency !== market.currency)))
  )
    return null;

  await tx.$queryRaw`SELECT l.id FROM stock_balance b JOIN lot l ON l.id=b.lot_id
    WHERE b.product_id=${productId}::uuid ORDER BY l.id FOR SHARE OF l`;
  const balances = await tx.stockBalance.findMany({
    where: { productId, warehouseId: offer.locationId, lotId: { not: null } },
    include: { lot: true },
    orderBy: [{ lot: { expiresOn: 'asc' } }, { lotId: 'asc' }],
  });
  const held = await tx.$queryRaw<{ lot_id: string; held: bigint }[]>`
    SELECT c.lot_id,sum(a.quantity) AS held FROM stock_hold h
    JOIN lot_allocation a ON (h.source='visit' AND h.source_id=a.reservation_id)
      OR (h.source='order' AND h.source_id=a.order_item_id)
    JOIN cosmetic_compliance c ON c.id=a.compliance_id
    WHERE h.product_id=${productId}::uuid
      AND (a.order_item_id IS NULL OR a.order_item_id IS DISTINCT FROM ${source && 'orderItemId' in source ? source.orderItemId : null}::uuid)
    GROUP BY c.lot_id`;
  const otherHolds = new Map(held.map((row) => [row.lot_id, Number(row.held)]));
  const assigned = source ? await tx.lotAllocation.findMany({ where: source }) : [];
  const fixed = new Map(assigned.map((a) => [a.complianceId, a.quantity]));
  const now = new Date();
  const checks = new Map(
    offer.cosmeticChecks
      .filter(
        (c) =>
          c.sellerId === offer.sellerId &&
          c.countryCode === (order?.country ?? market?.countryCode),
      )
      .map((c) => [c.lotId, c]),
  );
  const plan: Plan = { parts: [], remaining: [] };
  let needed = quantity;
  for (const { lot, quantity: count } of balances) {
    if (!lot) continue;
    const check = checks.get(lot.id);
    let take = 0;
    if (
      check &&
      needed &&
      (dispatched || complianceStatus(check, lot, offer, market, now) === 'approved')
    ) {
      const free = Math.max(0, count - (otherHolds.get(lot.id) ?? 0));
      take = source ? (fixed.get(check.id) ?? 0) : Math.min(free, needed);
      if (take > free || take > needed) return null;
      if (take) {
        plan.parts.push({ complianceId: check.id, quantity: take });
        needed -= take;
      }
    }
    if (count > take)
      plan.remaining.push({
        productId,
        warehouseId: offer.locationId,
        lotId: lot.id,
        quantity: count - take,
      });
  }
  return needed ? null : plan;
}

export async function requireLots(tx: Tx, productId: string, quantity: number, context: Context) {
  const plan = await planLots(tx, productId, quantity, context);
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
