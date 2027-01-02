import type { Prisma, Product } from '../../generated/prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { AppException } from '../../common/app-exception';
import { storable } from '../../common/same-text';
import { serializable } from '../../common/serializable';
import {
  cardIdsByEan,
  conflictReason,
  eanCards,
  gtinCodes,
  rememberEan,
  requestReview,
  validGtin,
} from '../catalog-ean';
import { offerFields } from '../import-fields';
import { clientShopOpened, productMarket } from '../country-settings';
import { confirmStock, recordGap, stockInputs, stockPlan, type StockInputs } from './base-stock';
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
 * Keep invalid input (undefined) distinct from a missing code (null).
 */
export const normalEan = (value: string | null): string | null | undefined => {
  const digits = value?.replace(/[\s\-'="]+/g, '') ?? '';
  if (!value?.trim() || /^0+$/.test(digits)) return null;
  return validGtin(digits) ? digits : undefined;
};

/** Two products of one catalogue or file stay two, even when the seller gave them one code. */
const sourceOf = (ref: string) => /^(feed:|base:[^:]*:)/.exec(ref)?.[0] ?? ref;

// Match the same active salon offers as the import, in bulk for the whole preview.
export async function sellerPreview<T extends { ean: string | null }>(
  db: Prisma.TransactionClient,
  locationId: string,
  rows: T[],
  refOf: (row: T) => string,
) {
  const eans = rows.map((row) => normalEan(row.ean) ?? null);
  const codes = eans.flatMap((code) => (code ? gtinCodes(code) : []));
  const [offers, cardOf] = await Promise.all([
    db.product.findMany({
      where: {
        locationId,
        OR: [
          { externalRef: { in: rows.map(refOf) } },
          { status: 'active', barcode: { in: codes } },
        ],
      },
      select: { id: true, externalRef: true, catalogProductId: true, barcode: true, status: true },
    }),
    cardIdsByEan(db, eans),
  ]);
  const byRef = new Map(offers.map((offer) => [offer.externalRef, offer]));
  const byCode = new Map(
    offers.filter((offer) => offer.status === 'active').map((offer) => [offer.barcode, offer]),
  );
  return (row: T) => {
    const ean = normalEan(row.ean);
    if (ean === undefined) return { ean: null, importedProductId: null, catalogProductId: null };
    const mine =
      byRef.get(refOf(row)) ??
      (ean
        ? gtinCodes(ean)
            .map((code) => byCode.get(code))
            .find((offer) => offer && !offer.externalRef?.startsWith(sourceOf(refOf(row))))
        : null);
    return {
      ean,
      importedProductId: mine?.id ?? null,
      catalogProductId: mine?.catalogProductId ?? cardOf(ean),
    };
  };
}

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
  const decision = await requestReview(tx, locationId, userId, ean, reason, matches, {
    source: 'Base',
    key: externalRef,
    name: cut(input.name, 120),
    // Both renewal and re-import must submit the same evidence for a rename.
    ...(reason !== 'name' && input.description !== undefined
      ? { description: input.description }
      : {}),
  });
  if (decision === 'approved') return null;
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
  input: SellerProductInput,
  base?: {
    id: string;
    warehouseId: string;
    stockBefore: ReadonlyMap<string, StockInputs>;
    writesEnabled: boolean;
  },
): Promise<
  | 'CATALOG_REVIEW'
  | {
      product: 'created' | 'updated';
      card: 'created' | 'matched' | 'kept';
      catalogProductId: string;
    }
> {
  const ean = normalEan(input.ean);
  if (ean === undefined) throw new AppException(400, 'INVALID_EAN', 'Invalid GTIN');
  const p = { ...input, ean };
  // Another import may make the same card or product at this moment: the next try finds it.
  return serializable(prisma, async (tx) => {
    const connection = base && (await lockConnection(tx, base.id));
    const codes = p.ean ? gtinCodes(p.ean) : [];
    // A different source can already own this barcode in the same salon.
    const existing =
      (await tx.product.findFirst({ where: { locationId, externalRef: p.externalRef } })) ??
      (p.ean
        ? await tx.product.findFirst({
            where: {
              locationId,
              barcode: { in: codes },
              status: 'active',
              OR: [
                { externalRef: null },
                { NOT: { externalRef: { startsWith: sourceOf(p.externalRef) } } },
              ],
            },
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
    if (review === 'blocked') return 'CATALOG_REVIEW' as const;
    const market = await sellerMarket(tx, locationId, existing, p.currency);
    // Keep an existing spelling of the GTIN and never take a reserved barcode.
    const code =
      existing?.barcode && codes.includes(existing.barcode)
        ? existing.barcode
        : (found?.matchedEan ?? p.ean);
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
    // A repeat import uses the same adjustments as the scheduler, without sending.
    let stockQuantity = p.stockQuantity;
    let expected: number | undefined;
    const salonCounts = connection?.stockMaster === 'vibni';
    // Where the salon counts, joining its own product to Base keeps its count.
    if (salonCounts && existing && existing.stockQuantity !== null)
      stockQuantity = existing.stockQuantity;
    if (base && existing?.externalRef === p.externalRef) {
      const current = await tx.product.findUniqueOrThrow({
        where: { id: existing.id },
        select: { externalRef: true, ...stockInputs },
      });
      const plan = stockPlan(
        base.stockBefore.get(existing.id),
        current,
        { ...base, stockMaster: connection?.stockMaster },
        p.stockQuantity,
        base.writesEnabled,
      );
      stockQuantity = plan.stock;
      expected = plan.expected;
      if (plan.covered) await confirmStock(tx, plan.covered);
    }
    const data = {
      name: review === 'rename' && existing ? existing.name : p.name,
      priceGrosze: p.priceGrosze,
      stockQuantity,
      barcode,
      // Orders and scheduled stock updates rely on the Base reference.
      externalRef: p.source === 'Base' ? p.externalRef : (existing?.externalRef ?? p.externalRef),
      catalogProductId,
      inSalonShop: p.inSalonShop || !!existing?.inSalonShop,
      inMarketplace:
        (p.online && (await clientShopOpened(tx, market.country))) || !!existing?.inMarketplace,
    } satisfies Prisma.ProductUncheckedUpdateInput;
    if (existing) {
      const changes = { ...managed.forProduct(data), externalRef: data.externalRef };
      if (p.source === 'Plik') {
        // Blank cells carry no instruction. Keep the previous snapshot even
        // when this file changes other fields after a sale.
        if (p.stockQuantity === null || p.stockQuantity === managed.lastFileStock)
          delete changes.stockQuantity;
        data.stockQuantity = p.stockQuantity ?? managed.lastFileStock;
      }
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
      if (base && p.stockQuantity !== null)
        await recordGap(
          tx,
          existing.id,
          base.id,
          p.stockQuantity,
          changes.stockQuantity === undefined ? existing.stockQuantity : changes.stockQuantity,
          expected ?? (salonCounts ? p.stockQuantity : undefined),
        );
      if (changes.stockQuantity !== undefined && existing.stockQuantity !== changes.stockQuantity) {
        await stockMoved(
          tx,
          existing.id,
          existing.stockQuantity,
          changes.stockQuantity,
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
}

/** Errors about one product only: the import skips it (nothing of it is written) and goes on. */
export const PRODUCT_CONFLICTS = [
  'INVALID_EAN',
  'CARD_UNLINKED',
  'CATALOG_REVIEW',
  'OTHER_MARKET',
] as const;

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
