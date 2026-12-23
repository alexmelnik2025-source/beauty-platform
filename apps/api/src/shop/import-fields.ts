import { isDeepStrictEqual } from 'node:util';
import type { Prisma, Product } from '../generated/prisma/client';
import type { CatalogProductResponse } from './shop.schemas';

type Tx = Prisma.TransactionClient;
type Values = Record<string, string | number | boolean | null | undefined>;

// Compare against what the importer actually wrote, never against the next file.
// Omitted fields stay omitted on subsequent imports, even if a later file happens
// to agree with the manual edit. Both visibility flags form a single choice.
async function ownedFields<T extends Values>(
  tx: Tx,
  action: string,
  id: string | undefined,
  current: T,
  firstImport: boolean,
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
    Object.keys(current).filter(
      (key) => firstImport || (key in previous && previous[key] === current[key]),
    ),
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
    hasHistory: !!prior,
    owns: (key: keyof T) => allowed.has(String(key)),
    async record(
      entityId: string,
      values: Partial<T>,
      actor?: { organizationId: string; actorUserId: string },
    ) {
      const metadata = filter({ ...current, ...values });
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

export function offerFields(tx: Tx, p?: Product | null) {
  return ownedFields(
    tx,
    'catalog.offer_fields',
    p?.id,
    {
      name: p?.name ?? null,
      barcode: p?.barcode ?? null,
      sku: p?.sku ?? null,
      variantLabel: p?.variantLabel ?? null,
      priceGrosze: p?.priceGrosze ?? null,
      stockQuantity: p?.stockQuantity ?? null,
      catalogProductId: p?.catalogProductId ?? null,
      inSalonShop: p?.inSalonShop ?? false,
      inMarketplace: p?.inMarketplace ?? false,
    },
    !p?.externalRef && !p?.catalogProductId,
  );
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
    !c,
  );
}
