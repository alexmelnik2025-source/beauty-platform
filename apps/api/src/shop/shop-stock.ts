import { z } from 'zod';
import { createProductSchema } from '../booking/products.schemas';
import { AppException, notFound } from '../common/app-exception';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { Prisma } from '../generated/prisma/client';
import { complianceStatus, offerDetails } from './cosmetics';
import { productMarket, purchaseMarket } from './country-settings';
import { offerFields } from './import-fields';
import { heldQuantities } from './put-aside';
import { reconcileLotInTransaction } from './stock-lots';

type Tx = Prisma.TransactionClient;
const quantity = z.number().int().min(0).max(100_000);
const label = z.string().trim().min(1).max(120);
const version = z.string().min(1).max(200);
const change = new ZodValidationPipe(
  z.discriminatedUnion('action', [
    z.strictObject({
      action: z.literal('promotion'),
      version,
      priceGrosze: createProductSchema.shape.priceGrosze.positive().nullable(),
    }),
    z.strictObject({ action: z.literal('count'), version, lotId: z.uuid(), quantity }),
    z
      .strictObject({
        action: z.literal('add'),
        version,
        manufacturer: label,
        code: label,
        quantity: quantity.positive(),
        expiresOn: z.iso.date().nullable(),
        paoMonths: z.number().int().positive().max(120).nullable(),
      })
      .refine((value) => value.expiresOn || value.paoMonths, { path: ['expiresOn'] }),
  ]),
);

async function current(tx: Tx, locationId: string, productId: string) {
  const product = await tx.product.findFirst({
    where: { id: productId, locationId, status: 'active' },
    include: { sellerOffer: { select: { sellerId: true, variantId: true } } },
  });
  if (!product) throw notFound('Product');
  // Partitioning stock writes the LOT journal without changing Product.updatedAt.
  const last = await tx.lotMovement.findFirst({
    where: { productId },
    orderBy: { id: 'desc' },
    select: { id: true },
  });
  const version = [
    product.updatedAt.toISOString(),
    product.priceGrosze,
    product.compareAtPriceGrosze,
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
  const balances = await tx.stockBalance.findMany({
    where: { productId, warehouseId: locationId },
    include: { lot: true },
    orderBy: [{ lot: { expiresOn: 'asc' } }, { lotId: 'asc' }],
  });
  const offer = await tx.sellerOffer.findUnique({
    where: { legacyProductId: productId },
    include: { ...offerDetails, cosmeticChecks: true },
  });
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
    const after = await tx.product.update({
      where: { id: productId },
      data: {
        priceGrosze: input.priceGrosze ?? regular,
        compareAtPriceGrosze: input.priceGrosze === null ? null : regular,
      },
    });
    if (product.externalRef)
      await (await offerFields(tx, product, after)).record(productId, {}, actor);
    return;
  }

  const offer = product.sellerOffer;
  if (!offer?.variantId) throw notFound('Offer');
  const scope = { productId, warehouseId: locationId, sellerId: offer.sellerId };
  let lotId: string;
  if (input.action === 'count') {
    lotId = input.lotId;
    const balance = await tx.stockBalance.findFirst({
      where: { productId, warehouseId: locationId, lotId },
    });
    if (!balance) throw notFound('LOT');
    const reserved = (await allocated(tx, productId)).get(lotId) ?? 0;
    if (input.quantity < reserved)
      throw new AppException(409, 'OUT_OF_STOCK', 'LOT already reserved');
  } else {
    const { manufacturer, code, expiresOn, paoMonths } = input;
    const key = { variantId: offer.variantId, manufacturer, code };
    // LOT identity is shared. Never replace another seller's label or recall decision.
    await tx.lot.createMany({
      data: [{ ...key, expiresOn: expiresOn ? new Date(expiresOn) : null, paoMonths }],
      skipDuplicates: true,
    });
    const lot = await tx.lot.findUniqueOrThrow({ where: { variantId_manufacturer_code: key } });
    if (
      (lot.expiresOn?.toISOString().slice(0, 10) ?? null) !== expiresOn ||
      lot.paoMonths !== paoMonths ||
      (await tx.stockBalance.findFirst({ where: { productId, lotId: lot.id } }))
    )
      throw new AppException(409, 'LOT_CONFLICT', 'Check the existing LOT and label');
    lotId = lot.id;
  }
  await reconcileLotInTransaction(tx, scope, lotId, input.quantity);
}
