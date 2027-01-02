import { isDeepStrictEqual } from 'node:util';
import type { Prisma, Product } from '../generated/prisma/client';
import type { CatalogProductResponse } from './shop.schemas';

type Tx = Prisma.TransactionClient;
type Values = Record<string, string | number | boolean | null | undefined>;

// The keys of an offer snapshot are the fields the importer still controls.
// Only an actual product edit can release them. A sale, return or delivery
// changes stock without editing the offer. Cards still use value comparison.
// Omitted fields stay omitted on subsequent imports, even if a later file happens
// to agree with the manual edit. Both visibility flags form a single choice.
async function ownedFields<T extends Values>(
  tx: Tx,
  action: 'catalog.offer_fields' | 'catalog.card_fields',
  id: string | undefined,
  current: T,
  initial: 'all' | 'priceAndStock' | 'none',
  edited?: T,
  restore?: keyof T & string,
) {
  const prior =
    id &&
    (await tx.auditLog.findFirst({
      where: { entityId: id, action },
      orderBy: { id: 'desc' },
      select: { metadata: true },
    }));
  const previous = prior ? (prior.metadata as Values) : {};
  const allowed = new Set(
    Object.keys(current).filter((key) => {
      if (key === restore) return true;
      if (edited && edited[key] !== current[key]) return false;
      if (!prior)
        return (
          initial === 'all' ||
          (initial === 'priceAndStock' && (key === 'priceGrosze' || key === 'stockQuantity'))
        );
      return (
        key in previous && (action === 'catalog.offer_fields' || previous[key] === current[key])
      );
    }),
  );
  if (!allowed.has('inSalonShop') || !allowed.has('inMarketplace')) {
    allowed.delete('inSalonShop');
    allowed.delete('inMarketplace');
  }
  function filter<V extends Values>(values: V): Partial<V> {
    return Object.fromEntries(
      Object.entries(values).filter(([key]) => allowed.has(key)),
    ) as Partial<V>;
  }
  return {
    filter,
    previous,
    hasSnapshot: !!prior,
    owns: (key: keyof T) => allowed.has(String(key)),
    async record(
      entityId: string,
      values: Partial<T>,
      actor?: { organizationId: string; actorUserId: string },
    ) {
      // Editing another field must not record a stock movement as an import.
      const metadata = filter(edited && prior ? previous : { ...current, ...values });
      if (restore && !(restore in metadata)) metadata[restore] = current[restore];
      if (prior && isDeepStrictEqual(previous, metadata)) return;
      await tx.auditLog.create({
        data: {
          ...actor,
          action,
          entityId,
          entityType: action === 'catalog.offer_fields' ? 'product' : 'catalog_product',
          metadata,
        },
      });
    },
  };
}

function offerValues(p?: Product | null) {
  return {
    name: p?.name ?? null,
    barcode: p?.barcode ?? null,
    sku: p?.sku ?? null,
    variantLabel: p?.variantLabel ?? null,
    priceGrosze: p?.priceAfterPromotionGrosze ?? p?.priceGrosze ?? null,
    stockQuantity: p?.stockQuantity ?? null,
    catalogProductId: p?.catalogProductId ?? null,
    inSalonShop: p?.inSalonShop ?? false,
    inMarketplace: p?.inMarketplace ?? false,
  };
}

// One query for the whole list. Legacy Base offers have no snapshot and
// still follow Base. A missing key in an existing snapshot means manual stock.
export async function manualBaseStock(tx: Tx, products: Product[]) {
  const ids = products.filter((p) => p.externalRef?.startsWith('base:')).map((p) => p.id);
  if (!ids.length) return new Set<string>();
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM (
      SELECT DISTINCT ON (entity_id) entity_id AS id, metadata
      FROM audit_log WHERE action = 'catalog.offer_fields' AND entity_id = ANY(${ids}::uuid[])
      ORDER BY entity_id, audit_log.id DESC
    ) latest WHERE NOT (metadata ? 'stockQuantity')`;
  return new Set(rows.map((r) => r.id));
}

export async function offerFields(
  tx: Tx,
  p?: Product | null,
  edited?: Product,
  resumeBaseStock = false,
) {
  // Before A08 only the source link identifies an imported offer. Never
  // infer permission to replace local descriptions, links or channels.
  const legacy =
    p?.externalRef?.startsWith('base:') ||
    p?.externalRef?.startsWith('catalog:') ||
    p?.externalRef?.startsWith('feed:');
  const managed = await ownedFields(
    tx,
    'catalog.offer_fields',
    p?.id,
    offerValues(p),
    legacy ? 'priceAndStock' : !p?.externalRef && !p?.catalogProductId ? 'all' : 'none',
    edited && offerValues(edited),
    resumeBaseStock ? 'stockQuantity' : undefined,
  );
  return {
    ...managed,
    followedStock: !managed.hasSnapshot || 'stockQuantity' in managed.previous,
    // Compare files against the last imported count, never against live inventory.
    lastFileStock:
      typeof managed.previous.stockQuantity === 'number' ? managed.previous.stockQuantity : null,
    // Apply ownership before redirecting the import. The audit snapshot always
    // uses the source field name, even while the public price is discounted.
    forProduct<V extends Values>(values: V) {
      const data: Partial<V> & { priceAfterPromotionGrosze?: number } = managed.filter(values);
      if (p?.priceAfterPromotionGrosze != null && typeof data.priceGrosze === 'number') {
        data.priceAfterPromotionGrosze = data.priceGrosze;
        delete data.priceGrosze;
      }
      return data;
    },
  };
}

export function cardFields(tx: Tx, c: CatalogProductResponse | null) {
  return ownedFields(
    tx,
    'catalog.card_fields',
    c?.id,
    {
      name: c?.name ?? null,
      brand: c?.brand ?? null,
      category: c?.category ?? null,
      ean: c?.ean ?? null,
      description: c?.description ?? null,
      photoId: c?.photoId ?? null,
    },
    c ? 'none' : 'all',
  );
}
