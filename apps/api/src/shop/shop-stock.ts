import { z } from 'zod';
import { createProductSchema } from '../booking/products.schemas';
import { AppException, notFound } from '../common/app-exception';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { Lot, Prisma } from '../generated/prisma/client';
import { complianceStatus, offerDetails } from './cosmetics';
import { productMarket, purchaseMarket } from './country-settings';
import { heldQuantities } from './put-aside';
import { offerBalances, offerLabels, offerLot, reconcileLotInTransaction } from './stock-lots';

type Tx = Prisma.TransactionClient;
const quantity = z.number().int().min(0).max(100_000);
const label = z.string().trim().min(1).max(120);
const version = z.string().min(1).max(200);
const dateFields = {
  expiresOn: z.iso.date().nullable(),
  paoMonths: z.number().int().positive().max(120).nullable(),
};
const change = new ZodValidationPipe(
  z.discriminatedUnion('action', [
    z.strictObject({
      action: z.literal('promotion'),
      version,
      priceGrosze: createProductSchema.shape.priceGrosze.positive().nullable(),
    }),
    z.strictObject({
      action: z.literal('count'),
      version,
      lotId: z.uuid().toLowerCase(),
      quantity,
    }),
    z
      .strictObject({
        action: z.literal('label'),
        version,
        lotId: z.uuid().toLowerCase(),
        ...dateFields,
      })
      .refine((value) => value.expiresOn || value.paoMonths, { path: ['expiresOn'] }),
    z
      .strictObject({
        action: z.literal('add'),
        version,
        manufacturer: label,
        code: label,
        quantity: quantity.positive(),
        ...dateFields,
      })
      .refine((value) => value.expiresOn || value.paoMonths, { path: ['expiresOn'] }),
  ]),
);

async function current(tx: Tx, locationId: string, productId: string) {
  const product = await tx.product.findFirst({
    where: { id: productId, locationId, status: 'active' },
    include: { sellerOffer: { include: { ...offerDetails, cosmeticChecks: true } } },
  });
  if (!product) throw notFound('Product');
  // Partitioning stock writes the LOT journal without changing Product.updatedAt.
  const last = await tx.lotMovement.findFirst({
    where: { productId },
    orderBy: { id: 'desc' },
    select: { id: true },
  });
  // Label-only edits leave quantities untouched. Labels persist across
  // recounts, so their revision sum advances on every correction.
  const version = [
    product.updatedAt.toISOString(),
    product.priceGrosze,
    product.compareAtPriceGrosze,
    product.priceAfterPromotionGrosze,
    product.sellerOffer?.lotLabels.reduce((n, l) => n + l.revision, 0),
    product.sellerOffer?.sellerId,
    product.sellerOffer?.variantId,
    last?.id,
  ].join('/');
  return { product, version };
}

async function allocated(tx: Tx, productId: string) {
  const rows = await tx.$queryRaw<{ lot_id: string; held: bigint }[]>`
    SELECT c.lot_id, sum(a.quantity) AS held FROM stock_hold h
    JOIN lot_allocation a ON (h.source='order' AND h.source_id=a.order_item_id)
      OR (h.source='visit' AND h.source_id=a.reservation_id)
    JOIN cosmetic_compliance c ON c.id=a.compliance_id
    WHERE h.product_id=${productId}::uuid GROUP BY c.lot_id`;
  return new Map(rows.map((row) => [row.lot_id, Number(row.held)]));
}

export async function shopStock(tx: Tx, locationId: string, productId: string) {
  const { product, version } = await current(tx, locationId, productId);
  const held = (await heldQuantities(tx, [productId])).get(productId) ?? 0;
  const offer = product.sellerOffer;
  const balances = await offerBalances(tx, productId, locationId, offer);
  const market = await purchaseMarket(tx, locationId);
  const checks = new Map(
    offer?.cosmeticChecks
      .filter((c) => c.countryCode === product.country && c.sellerId === offer.sellerId)
      .map((c) => [c.lotId, c]),
  );
  const reserved = await allocated(tx, productId);
  const now = new Date();
  const lots = balances.flatMap(({ lot, quantity }) => {
    if (!lot) return [];
    const check = checks.get(lot.id);
    return [
      {
        id: lot.id,
        manufacturer: lot.manufacturer,
        code: lot.code,
        quantity,
        held: reserved.get(lot.id) ?? 0,
        expiresOn: lot.expiresOn?.toISOString().slice(0, 10) ?? null,
        paoMonths: lot.paoMonths,
        status: lot.recalledAt
          ? 'recalled'
          : check && offer
            ? complianceStatus(check, lot, offer, market, now)
            : 'unchecked',
      } as const,
    ];
  });
  const { stockQuantity, priceGrosze, compareAtPriceGrosze } = product;
  return {
    version,
    stockQuantity,
    held,
    free: stockQuantity === null ? null : Math.max(0, stockQuantity - held),
    pending: balances.find((row) => row.lotId === null)?.quantity ?? null,
    canAssign: !!offer?.variantId && stockQuantity !== null,
    lots,
    priceGrosze,
    compareAtPriceGrosze:
      compareAtPriceGrosze && compareAtPriceGrosze > priceGrosze ? compareAtPriceGrosze : null,
  };
}

export async function changeShopStock(
  tx: Tx,
  locationId: string,
  productId: string,
  body: unknown,
  actor: { organizationId: string; actorUserId: string },
) {
  await tx.$queryRaw`SELECT id FROM product WHERE id=${productId}::uuid AND location_id=${locationId}::uuid FOR UPDATE`;
  const { product, version } = await current(tx, locationId, productId);
  const input = change.transform(body);
  if (input.version !== version)
    throw new AppException(409, 'VERSION_CONFLICT', 'Reload the product');

  if (input.action === 'promotion') {
    await productMarket(tx, locationId, product);
    const regular = Math.max(product.priceGrosze, product.compareAtPriceGrosze ?? 0);
    if (input.priceGrosze !== null && input.priceGrosze >= regular)
      throw new AppException(400, 'VALIDATION_ERROR', 'The promotion must reduce the price');
    const restore = product.priceAfterPromotionGrosze ?? regular;
    await tx.product.update({
      where: { id: productId },
      data: {
        priceGrosze: input.priceGrosze ?? restore,
        priceAfterPromotionGrosze: input.priceGrosze === null ? null : restore,
        compareAtPriceGrosze: input.priceGrosze === null ? null : regular,
      },
    });
    return;
  }

  const offer = product.sellerOffer;
  if (!offer?.variantId) throw notFound('Offer');
  const scope = { productId, warehouseId: locationId, sellerId: offer.sellerId };
  let lot: Lot;
  if (input.action === 'add') {
    const key = { variantId: offer.variantId, manufacturer: input.manufacturer, code: input.code };
    await tx.lot.createMany({ data: [key], skipDuplicates: true });
    lot = await tx.lot.findUniqueOrThrow({ where: { variantId_manufacturer_code: key } });
    if (await tx.stockBalance.findFirst({ where: { productId, lotId: lot.id } }))
      throw new AppException(409, 'LOT_CONFLICT', 'Edit the existing LOT');
    await reconcileLotInTransaction(tx, scope, lot.id, input.quantity);
  } else {
    const existing = await tx.lot.findFirst({
      where: {
        id: input.lotId,
        variantId: offer.variantId,
        balances: { some: { productId, warehouseId: locationId } },
      },
    });
    if (!existing) throw notFound('LOT');
    if (input.action === 'count') {
      const reserved = (await allocated(tx, productId)).get(existing.id) ?? 0;
      if (input.quantity < reserved)
        throw new AppException(409, 'OUT_OF_STOCK', 'LOT already reserved');
      return reconcileLotInTransaction(tx, scope, existing.id, input.quantity);
    }
    lot = existing;
  }

  const lotId = lot.id;
  const key = { productId, sellerId: offer.sellerId, lotId };
  const dates = {
    expiresOn: input.expiresOn ? new Date(input.expiresOn) : null,
    paoMonths: input.paoMonths,
  };
  const prior = offerLot(lot, offerLabels(offer));
  if (
    prior.expiresOn?.getTime() === dates.expiresOn?.getTime() &&
    prior.paoMonths === dates.paoMonths
  )
    return;
  await tx.offerLotLabel.upsert({
    where: { productId_sellerId_lotId: key },
    create: { ...key, ...dates },
    update: { ...dates, revision: { increment: 1 } },
  });
  // A review of a different physical label cannot authorize the corrected one.
  await tx.cosmeticCompliance.updateMany({
    where: { ...key, status: { in: ['approved', 'pending'] } },
    data: {
      version: { increment: 1 },
      status: 'pending',
      labelChecked: false,
      reviewedBy: null,
      reviewedAt: null,
      validUntil: null,
    },
  });
  await tx.auditLog.create({
    data: {
      ...actor,
      action: 'shop.lot_label',
      entityType: 'product',
      entityId: productId,
      metadata: { lotId, expiresOn: input.expiresOn, paoMonths: input.paoMonths },
    },
  });
}
