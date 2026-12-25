import { setTimeout as sleep } from 'node:timers/promises';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { AppException } from '../../common/app-exception';
import { conflictReason, eanCards, gtinCodes, rememberEan, requestReview } from '../catalog-ean';
import { offerFields } from '../import-fields';
import { productMarket } from '../country-settings';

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
 * Another import wrote the same card or product (P2002), or data this one had read (P2034; when
 * PostgreSQL says so only at COMMIT, Prisma passes on the driver's own error without a code).
 */
const isRace = (error: unknown): boolean => {
  const { code, cause } = (error ?? {}) as { code?: string; cause?: { kind?: string } };
  return code === 'P2002' || code === 'P2034' || cause?.kind === 'TransactionWriteConflict';
};

/** How many times one product is tried while other imports write at the same moment. */
const ATTEMPTS = 8;

/**
 * The code on the package as the catalogue keeps it (digits of EAN-8/UPC/EAN-13/GTIN-14), also
 * from '590… or ="590…", as spreadsheets keep a leading zero. Only zeros = "no code".
 */
export const normalEan = (value: string | null): string | null => {
  const digits = value?.replace(/[\s\-'="]+/g, '') ?? '';
  return /^(\d{8}|\d{12,14})$/.test(digits) && !/^0+$/.test(digits) ? digits : null;
};

/** Without NUL characters and halves of emoji: PostgreSQL refuses the whole row for one. */
export const storable = (text: string) => text.replaceAll('\0', '').replace(/\p{Cs}/gu, '');

export const cut = (value: string, max: number) => storable(value.trim().slice(0, max)).trim();

/** Sellers keep descriptions as HTML; the catalogue keeps plain text. */
export const plainText = (html: string | null, max: number): string | null => {
  if (!html) return null;
  const text = html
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
  attempt = 0,
): Promise<{
  product: 'created' | 'updated';
  card: 'created' | 'matched' | 'kept';
  catalogProductId: string;
}> {
  const result = await prisma
    .$transaction(
      async (tx) => {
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
        if (p.ean && p.source === 'Base') {
          const reason = await conflictReason(tx, matches, p, existing?.catalogProductId);
          if (reason) {
            await requestReview(tx, locationId, userId, p.ean, reason, {
              source: 'Base',
              key: p.externalRef,
              cards: matches.map((c) => c.id),
              name: p.name,
              description: p.description,
            });
            return null;
          }
        }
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

        if (p.ean && p.source === 'Base' && (!found || found.createdByLocationId === locationId))
          await rememberEan(tx, catalogProductId, found?.matchedEan ?? p.ean, p);
        const data = {
          name: p.name,
          priceGrosze: p.priceGrosze,
          stockQuantity: p.stockQuantity,
          barcode,
          externalRef: p.externalRef,
          catalogProductId,
          inSalonShop: p.inSalonShop || !!existing?.inSalonShop,
          inMarketplace: p.online || !!existing?.inMarketplace,
        } satisfies Prisma.ProductUncheckedUpdateInput;
        if (existing) {
          const changes = { ...managed.forProduct(data), externalRef: p.externalRef };
          await tx.product.update({ where: { id: existing.id }, data: changes });
          await managed.record(existing.id, data);
          if (managed.owns('stockQuantity') && existing.stockQuantity !== p.stockQuantity) {
            await stockMoved(
              tx,
              existing.id,
              existing.stockQuantity,
              p.stockQuantity,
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
      },
      { isolationLevel: 'Serializable' },
    )
    .catch(async (error: unknown) => {
      // Another import made the same card or product a moment ago: once more finds it. The pause
      // is random, so that two imports do not meet again.
      if (isRace(error) && attempt + 1 < ATTEMPTS) {
        await sleep(Math.random() * 20 * 2 ** attempt);
        return upsertSellerProduct(prisma, userId, locationId, p, attempt + 1);
      }
      throw error;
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
