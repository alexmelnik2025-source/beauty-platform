import type { Prisma, Product } from '../../generated/prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { AppException } from '../../common/app-exception';
import { storable } from '../../common/same-text';
import { serializable } from '../../common/serializable';
import { conflictReason, eanCards, gtinCodes, rememberEan, requestReview } from '../catalog-ean';
import { offerFields } from '../import-fields';
import { clientShopOpened, productMarket } from '../country-settings';
import { lockConnection } from './sync-runs';

/**
 * Task Q4: what an imported product writes into the salon — the same for Base and for feeds.
 */
export interface SellerProductInput {
  /** "base:<inventory>:<id>" or "feed:<key>": the product in the seller's own system. */
  externalRef: string;
  name: string;
  brand: string | null;
  ean: string | null;
  description: string | null;
  priceGrosze: number;
  currency: string;
  stockQuantity: number | null;
  /** Where clients see a new product. On one already there `false` hides nothing. */
  inSalonShop: boolean;
  online: boolean;
  /** Written as the note of stock changes: "Base" or "Plik". */
  source: string;
}

/**
 * The code on the package as the catalogue keeps it (digits of EAN-8/UPC/EAN-13/GTIN-14), also
 * from '590… or ="590…", as spreadsheets keep a leading zero. Only zeros = "no code".
 */
export const normalEan = (value: string | null): string | null => {
  const digits = value?.replace(/[\s\-'="]+/g, '') ?? '';
  return /^(\d{8}|\d{12,14})$/.test(digits) && !/^0+$/.test(digits) ? digits : null;
};

export const cut = (value: string, max: number) => storable(value.trim().slice(0, max)).trim();

/** Sellers keep descriptions as HTML; the catalogue keeps plain text. */
export const plainText = (html: string | null, max: number): string | null => {
  if (!html) return null;
  const text = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<\s*(br|\/p|\/li|\/h\d)\s*\/?>/gi, '\n')
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cut(text, max) || null;
};

/**
 * The market an imported price is written in. The salon's own market first: without one no price
 * can be written and the run stops. A product saved for another market is a fault of that one only.
 */
export async function sellerMarket(
  tx: Prisma.TransactionClient,
  locationId: string,
  existing: { country: string | null; currency: string | null } | null,
  currency: string,
) {
  const market = await productMarket(tx, locationId, null, currency);
  if (existing && (existing.country !== market.country || existing.currency !== market.currency))
    throw new AppException(409, 'OTHER_MARKET', 'Product market does not match the salon');
  return market;
}

// A new name alone must not freeze an already linked offer. Check the barcode as well
// as the card: two variants of the same card can have different codes.
export async function reviewBaseProduct(
  tx: Prisma.TransactionClient,
  locationId: string,
  userId: string | null,
  existing: Product | null,
  matches: Awaited<ReturnType<typeof eanCards>>,
  input: Pick<SellerProductInput, 'externalRef' | 'ean' | 'name'> & { description?: string | null },
) {
  const { ean, externalRef } = input;
  if (!ean) return null;
  const reason = await conflictReason(tx, matches, input, existing?.catalogProductId);
  if (!reason) return null;
  await requestReview(tx, locationId, userId, ean, reason, {
    source: 'Base',
    key: externalRef,
    cards: matches.map((c) => c.id),
    name: cut(input.name, 120),
    // Both renewal and re-import must submit the same evidence for a rename.
    ...(reason !== 'name' && input.description !== undefined
      ? { description: input.description }
      : {}),
  });
  return reason === 'name' &&
    existing?.externalRef === externalRef &&
    existing.catalogProductId &&
    existing.barcode &&
    gtinCodes(ean).includes(existing.barcode)
    ? 'rename'
    : 'blocked';
}

/**
 * One imported product becomes (or renews) the salon's product: the product imported before
 * from the same place, or the salon's own product with the same code, or a new one; joined to
 * the platform card with the same EAN, or to a new card.
 */
export async function upsertSellerProduct(
  prisma: PrismaService,
  userId: string,
  locationId: string,
  p: SellerProductInput,
  base?: { integrationId: string; stockBefore: ReadonlyMap<string, number | null> },
): Promise<{
  product: 'created' | 'updated';
  card: 'created' | 'matched' | 'kept';
  catalogProductId: string;
}> {
  // Another import may make the same card or product at this moment: the next try finds it.
  const result = await serializable(prisma, async (tx) => {
    if (base) await lockConnection(tx, base.integrationId);
    const codes = p.ean ? gtinCodes(p.ean) : [];
    // The same product imported before, or the salon's own product with the same code.
    const existing =
      (await tx.product.findFirst({ where: { locationId, externalRef: p.externalRef } })) ??
      (p.ean
        ? await tx.product.findFirst({
            where: { locationId, barcode: { in: codes }, externalRef: null, status: 'active' },
          })
        : null);
    const managed = await offerFields(tx, existing);
    if (existing && !managed.owns('catalogProductId') && !existing.catalogProductId)
      throw new AppException(409, 'CARD_UNLINKED', 'The salon removed this catalogue link');
    const matches = p.ean ? await eanCards(tx, p.ean) : [];
    const found = matches[0];
    const review =
      p.source === 'Base'
        ? await reviewBaseProduct(tx, locationId, userId, existing, matches, p)
        : null;
    if (review === 'blocked') return null;
    const market = await sellerMarket(tx, locationId, existing, p.currency);
    // Another imported product of this salon already carries the code: this one goes without it.
    const code = found?.matchedEan ?? p.ean;
    const barcodeFree =
      code &&
      !(await tx.product.findFirst({
        where: {
          locationId,
          barcode: { in: codes },
          NOT: existing ? { id: existing.id } : undefined,
        },
        select: { id: true },
      }));
    const barcode = barcodeFree ? code : (existing?.barcode ?? null);

    let card: 'created' | 'matched' | 'kept' = 'kept';
    let catalogProductId = existing?.catalogProductId ?? null;
    if (!catalogProductId) {
      if (found) {
        catalogProductId = found.id;
        card = 'matched';
      } else {
        catalogProductId = (
          await tx.catalogProduct.create({
            data: {
              name: p.name,
              brand: p.brand,
              ean: p.ean,
              description: p.description,
              createdByLocationId: locationId,
            },
            select: { id: true },
          })
        ).id;
        card = 'created';
      }
    }

    if (
      !review &&
      p.ean &&
      p.source === 'Base' &&
      (!found || found.createdByLocationId === locationId)
    )
      await rememberEan(tx, catalogProductId, found?.matchedEan ?? p.ean, p);
    // A repeat import must not undo movements committed during the Base request.
    const stockChanged =
      base &&
      existing &&
      base.stockBefore.has(existing.id) &&
      existing.stockQuantity !== base.stockBefore.get(existing.id);
    const data = {
      name: review === 'rename' && existing ? existing.name : p.name,
      priceGrosze: p.priceGrosze,
      stockQuantity: stockChanged ? existing.stockQuantity : p.stockQuantity,
      barcode,
      externalRef: p.externalRef,
      catalogProductId,
      inSalonShop: p.inSalonShop || !!existing?.inSalonShop,
      inMarketplace:
        (p.online && (await clientShopOpened(tx, market.country))) || !!existing?.inMarketplace,
    } satisfies Prisma.ProductUncheckedUpdateInput;
    if (existing) {
      const changes = { ...managed.forProduct(data), externalRef: p.externalRef };
      // Even an identical UPDATE changes updatedAt and can exhaust another import's retries.
      // Compare the actual patch, including promotion prices and locally managed fields.
      if (
        p.source !== 'Plik' ||
        (Object.keys(changes) as (keyof typeof changes)[]).some(
          (key) => changes[key] !== undefined && changes[key] !== existing[key],
        )
      ) {
        await tx.product.update({ where: { id: existing.id }, data: changes });
      }
      await managed.record(existing.id, data);
      if (managed.owns('stockQuantity') && existing.stockQuantity !== data.stockQuantity) {
        await stockMoved(
          tx,
          existing.id,
          existing.stockQuantity,
          data.stockQuantity,
          userId,
          p.source,
        );
      }
      return { product: 'updated' as const, card, catalogProductId };
    }
    const created = await tx.product.create({ data: { ...data, locationId, ...market } });
    await managed.record(created.id, data);
    if (p.stockQuantity !== null && p.stockQuantity > 0) {
      await stockMoved(tx, created.id, null, p.stockQuantity, userId, p.source);
    }
    return { product: 'created' as const, card, catalogProductId };
  });
  // Throw outside the transaction so the review survives the rejected write.
  if (!result) throw new AppException(409, 'CATALOG_REVIEW', 'EAN submitted for review');
  return result;
}

/** Errors about one product only: the import skips it (nothing of it is written) and goes on. */
export const PRODUCT_CONFLICTS = ['CARD_UNLINKED', 'CATALOG_REVIEW', 'OTHER_MARKET'] as const;

/** Why this product was refused; any other error stops the import. */
export function productConflict(error: unknown): (typeof PRODUCT_CONFLICTS)[number] {
  const reason =
    error instanceof AppException && PRODUCT_CONFLICTS.find((code) => code === error.code);
  if (!reason) throw error;
  return reason;
}

/** The pieces the seller's system reports, written down as a correction (task 440's history). */
export function stockMoved(
  tx: Prisma.TransactionClient,
  productId: string,
  before: number | null,
  after: number | null,
  userId: string | null,
  note: string,
) {
  return tx.stockMovement.create({
    data: {
      productId,
      kind: 'correction',
      change: (after ?? 0) - (before ?? 0),
      quantityAfter: after,
      createdByUserId: userId,
      note,
    },
  });
}
