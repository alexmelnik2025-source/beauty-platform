import { z } from 'zod';
import { hashToken } from '../common/crypto';
import type { Customer, Prisma } from '../generated/prisma/client';
import { matchesPick, matchesRecipient } from '../shop/master-picks';
import { visitPhotoSchema } from './visit-photos.responses';
import { visiblePhotoRows, type VisitPhotosService } from './visit-photos.service';

const purchase = z.strictObject({
  name: z.string(),
  quantity: z.number().int(),
  unitPriceGrosze: z.number().int(),
  currency: z.string().nullable().describe('Unknown for some historical sales'),
  soldAt: z.string(),
});

export const exportedCounterSales = z.array(
  z.strictObject({
    salon: z.string(),
    products: z.array(purchase),
  }),
);

export const visitExportFields = {
  wishPhotos: z
    .array(visitPhotoSchema)
    .describe('Client-visible example photos, signed for one hour'),
  purchasedProducts: z.array(purchase),
  usedProducts: z.array(z.strictObject({ name: z.string(), variantLabel: z.string().nullable() })),
  recommendation: z
    .strictObject({
      sharedAt: z.string(),
      items: z.array(
        z.strictObject({
          marketOfferId: z.string(),
          name: z.string().nullable().describe('Null if the original offer no longer matches'),
          variantLabel: z.string().nullable(),
        }),
      ),
    })
    .nullable(),
};

const oldestFirst = [
  { createdAt: 'asc' },
  { id: 'asc' },
] satisfies Prisma.ProductSaleOrderByWithRelationInput[];
const sales = {
  select: {
    locationId: true,
    name: true,
    quantity: true,
    unitPriceGrosze: true,
    currency: true,
    createdAt: true,
  },
  orderBy: oldestFirst,
};

export const counterSaleRows = {
  where: { cancelledAt: null },
  orderBy: oldestFirst,
  select: {
    locationId: true,
    location: { select: { organizationId: true, name: true } },
    lines: sales,
  },
} satisfies Prisma.CounterSaleFindManyArgs;

type Sale = Prisma.ProductSaleGetPayload<typeof sales>;
function purchases(lines: Sale[], locationId: string) {
  return lines
    .filter((line) => line.locationId === locationId)
    .map((line) => ({
      name: line.name,
      quantity: line.quantity,
      unitPriceGrosze: line.unitPriceGrosze,
      currency: line.currency,
      soldAt: line.createdAt.toISOString(),
    }));
}

export function exportCounterSales(
  rows: Prisma.CounterSaleGetPayload<typeof counterSaleRows>[],
  organizationId: string,
) {
  return rows
    .filter((s) => s.location.organizationId === organizationId)
    .map((s) => ({ salon: s.location.name, products: purchases(s.lines, s.locationId) }))
    .filter((s) => s.products.length);
}

export const visitExportRows = () =>
  ({
    wishPhotos: visiblePhotoRows(),
    productSales: sales,
    usedProducts: {
      select: { product: { select: { locationId: true, name: true, variantLabel: true } } },
      orderBy: { productId: 'asc' },
    },
    recommendation: { include: { items: { orderBy: { marketOfferId: 'asc' } } } },
  }) satisfies Prisma.AppointmentInclude;

type Visit = Prisma.AppointmentGetPayload<{ include: ReturnType<typeof visitExportRows> }>;

// Historical picks survive delisting. Resolve names in one batch, never from a
// replacement offer, and never export recipient hashes, costs or stock details.
export async function visitExporter(
  db: Prisma.TransactionClient,
  photos: VisitPhotosService,
  visits: Visit[],
) {
  const ids = visits.flatMap((v) => v.recommendation?.items.map((i) => i.marketOfferId) ?? []);
  const offers = ids.length
    ? await db.product.findMany({
        where: { marketOfferId: { in: ids } },
        select: {
          locationId: true,
          marketOfferId: true,
          name: true,
          variantLabel: true,
          sellerOffer: { select: { sellerId: true, variantId: true } },
        },
      })
    : [];
  const byId = new Map(offers.map((p) => [p.marketOfferId, p]));
  return (v: Visit, customer: Pick<Customer, 'id' | 'email'>) => {
    const rec = v.recommendation;
    const recommendation =
      rec &&
      customer.email &&
      matchesRecipient(rec, customer.id, v.staffId, hashToken(customer.email))
        ? {
            sharedAt: rec.createdAt.toISOString(),
            items: rec.items.map((item) => {
              const offer = byId.get(item.marketOfferId);
              const original =
                offer?.locationId === v.locationId && matchesPick(item, offer) ? offer : null;
              return {
                marketOfferId: item.marketOfferId,
                name: original?.name ?? null,
                variantLabel: original?.variantLabel ?? null,
              };
            }),
          }
        : null;
    return {
      wishPhotos: v.wishPhotos
        .filter((p) => p.locationId === v.locationId)
        .map((p) => photos.exportPhoto(p)),
      purchasedProducts: purchases(v.productSales, v.locationId),
      usedProducts: v.usedProducts
        .filter((u) => u.product.locationId === v.locationId)
        .map(({ product }) => ({ name: product.name, variantLabel: product.variantLabel })),
      recommendation,
    };
  };
}
