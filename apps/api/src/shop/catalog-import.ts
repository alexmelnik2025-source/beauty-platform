import type { INestApplicationContext } from '@nestjs/common';
import { z } from 'zod';
import { createProductSchema } from '../booking/products.schemas';
import { ProductsService } from '../booking/products.service';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import type { Prisma } from '../generated/prisma/client';
import { membershipPermissions } from '../organizations/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { downloadDescription, downloadPhoto } from './catalog-media';
import { createCatalogProductSchema } from './shop.schemas';
import { ShopService } from './shop.service';

const itemSchema = z
  .object({
    key: z.string().trim().min(1).max(200),
    name: createCatalogProductSchema.shape.name,
    brand: createCatalogProductSchema.shape.brand.unwrap().unwrap(),
    category: createCatalogProductSchema.shape.category.unwrap(),
    ean: createCatalogProductSchema.shape.ean,
    barcode: createProductSchema.shape.barcode,
    priceGrosze: createProductSchema.shape.priceGrosze,
    stock: createProductSchema.shape.stockQuantity.unwrap().unwrap(),
    inSalonShop: z.boolean(),
    inMarketplace: z.boolean(),
    offer: z.boolean(),
    sourceHandle: z.string().regex(/^[a-z0-9-]+$/i),
    image: z.url().nullable(),
  })
  .refine(
    (row) => !row.offer || (row.stock > 0 && (!row.inMarketplace || row.inSalonShop)),
    'Проверьте остаток и каналы продажи',
  )
  .refine((row) => !row.offer || row.name.length <= 80, 'Название товара салона длиннее 80 знаков');

type Item = z.infer<typeof itemSchema>;
type Tx = Prisma.TransactionClient;

export interface ImportOptions {
  location: string;
  as: string;
  dryRun: boolean;
}

async function findOffer(tx: Tx, locationId: string, item: Item) {
  const externalRef = 'catalog:' + item.key;
  const byCode = await tx.product.findMany({
    where: {
      locationId,
      OR: [{ externalRef }, ...(item.barcode ? [{ barcode: item.barcode }] : [])],
    },
  });
  if (byCode.length > 1) throw new Error('Штрихкод и key указывают на разные товары');
  if (byCode[0]) return byCode[0];
  const byName = await tx.product.findMany({
    where: {
      locationId,
      name: { equals: item.name, mode: 'insensitive' },
      externalRef: null,
      status: 'active',
      ...(item.barcode ? { barcode: null } : {}),
    },
    take: 2,
  });
  if (byName.length > 1) throw new Error('Несколько товаров с таким названием');
  return byName[0];
}

async function findCard(tx: Tx, item: Item, linkedId?: string | null) {
  const byEan = item.ean ? await tx.catalogProduct.findUnique({ where: { ean: item.ean } }) : null;
  if (byEan) return byEan;
  const cards = await tx.catalogProduct.findMany({
    where: {
      brand: { equals: item.brand, mode: 'insensitive' },
      name: { equals: item.name, mode: 'insensitive' },
      ...(item.ean ? { ean: null } : {}),
    },
    take: 2,
  });
  if (cards.length > 1) throw new Error('Несколько карточек с такой маркой и названием');
  if (cards[0] || !linkedId) return cards[0];
  // A rename of an imported item without an EAN must not strand its old card.
  const linked = await tx.catalogProduct.findUnique({ where: { id: linkedId } });
  if (linked?.ean && item.ean && linked.ean !== item.ean)
    throw new Error('Другой EAN у связанной карточки');
  return linked;
}

export async function importCatalog(
  app: INestApplicationContext,
  file: unknown,
  options: ImportOptions,
) {
  const { items } = z.object({ items: z.array(z.unknown()).min(1) }).parse(file);
  const prisma = app.get(PrismaService);
  const shop = app.get(ShopService);
  const products = app.get(ProductsService);
  const audit = app.get(AuditService);
  const location = await prisma.location.findUnique({
    where: { slug: options.location.trim().toLowerCase() },
    select: { id: true, organizationId: true },
  });
  if (!location) throw new Error('Салон с указанным slug не найден');
  const { id: locationId, organizationId } = location;
  const owner = await prisma.membership.findFirst({
    where: {
      organizationId,
      status: 'active',
      role: 'owner',
      user: { email: options.as.trim().toLowerCase() },
    },
    include: { staffCategory: true },
  });
  if (!owner) throw new Error('Указанный пользователь не является действующим владельцем салона');
  const membership: MembershipContext = {
    membershipId: owner.id,
    organizationId,
    role: owner.role,
    locationIds: [],
    access: 'owner',
    permissions: membershipPermissions(owner),
  };
  const { userId } = owner;
  const summary = { created: 0, updated: 0, skipped: [] as string[], warnings: [] as string[] };
  // Group by source handle, never by similar product names. Keep each original
  // externalRef and stock row when reimporting a previously split catalogue.
  const groups = new Map<string, Item[]>();
  for (const raw of items) {
    const row = itemSchema.safeParse(raw);
    if (!row.success) continue;
    const handle = row.data.sourceHandle;
    groups.set(handle, [...(groups.get(handle) ?? []), row.data]);
  }
  const importedCards = new Map<string, string>();
  const seen = new Set<string>();
  for (const [index, raw] of items.entries()) {
    const parsed = itemSchema.safeParse(raw);
    if (!parsed.success) {
      summary.skipped.push(
        `#${index + 1} — ${parsed.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join(', ')}`,
      );
      continue;
    }
    const item = parsed.data;
    const siblings = groups.get(item.sourceHandle)!;
    const grouped = siblings.length > 1;
    const importedId = importedCards.get(item.sourceHandle);
    const parts = item.name.match(/^(.+?)(?: · (.+)| (\d+(?:[.,]\d+)?\s*(?:ml|l|g|kg)))$/i);
    const label = grouped ? (parts?.[2] ?? parts?.[3] ?? item.name) : undefined;
    // A previous row may have rolled back. Only shorten a lone name when its peer succeeded.
    const cardName =
      grouped && (importedId || siblings[0]!.key === item.key)
        ? (parts?.[1] ?? item.name)
        : item.name;
    try {
      if (seen.has(item.key)) throw new Error('Повтор key в файле');
      seen.add(item.key);
      // Do not wait on external services while holding database locks.
      const [description, photo] = options.dryRun
        ? [null, null]
        : await Promise.all([
            downloadDescription(item.sourceHandle),
            item.image ? downloadPhoto(item.image) : null,
          ]);
      if (!options.dryRun && !description)
        summary.warnings.push(`${item.key} — нет описания с сайта`);
      const result = await prisma.$transaction(
        async (tx) => {
          const existing = item.offer ? await findOffer(tx, locationId, item) : undefined;
          const linked = importedId ?? (existing?.variantLabel ? existing.catalogProductId : null);
          const match =
            grouped && linked
              ? { id: linked }
              : await findCard(tx, item, existing?.catalogProductId);
          if (existing?.catalogProductId && existing.catalogProductId !== match?.id) {
            if (!grouped || existing.externalRef !== 'catalog:' + item.key)
              throw new Error('Товар уже связан с другой карточкой');
          }
          const current = match ? await shop.get(membership, locationId, match.id, tx) : null;
          if (current && !current.editable && !item.offer)
            throw new Error('Общую карточку нельзя изменить');
          const status = (item.offer ? existing : current) ? 'updated' : 'created';
          if (options.dryRun) return { status, cardId: undefined } as const;

          const fields = {
            name: importedId && current ? current.name : cardName,
            brand: item.brand,
            category: item.category,
            ean: (grouped && current ? current.ean : item.ean) ?? undefined,
            description: description ?? undefined,
          };
          const card = current ?? (await shop.create(membership, locationId, fields, tx));
          if (current?.editable) await shop.update(membership, locationId, current.id, fields, tx);

          if (grouped && card.editable)
            await tx.catalogProduct.update({
              where: { id: card.id },
              data: { variantCodes: siblings.flatMap((row) => (row.ean ? [row.ean] : [])) },
            });
          let productId: string | undefined;
          if (item.offer) {
            const offer = {
              name: item.name,
              ...(label ? { variantLabel: label, sku: item.key } : {}),
              priceGrosze: item.priceGrosze,
              barcode: item.barcode ?? undefined,
              externalRef: existing?.externalRef ?? 'catalog:' + item.key,
              catalogProductId: card.id,
              inSalonShop: item.inSalonShop,
              inMarketplace: item.inMarketplace,
            };
            const product = existing
              ? await products.update(membership, userId, locationId, existing.id, offer, tx)
              : await products.create(membership, userId, locationId, offer, tx);
            productId = product.id;
            await products.applyStocktake(
              tx,
              userId,
              locationId,
              { counts: [{ productId, quantity: item.stock }] },
              'stocktake',
            );
          }
          if (
            photo &&
            (!grouped || item.key === siblings[0]!.key || !card.photoId) &&
            (card.editable || !card.photoId)
          ) {
            await shop.replacePhoto(membership, locationId, card.id, async () => photo, tx);
          }
          await audit.record(
            {
              organizationId,
              actorUserId: userId,
              action: 'catalog.imported',
              entityType: productId ? 'product' : 'catalog_product',
              entityId: productId ?? card.id,
              metadata: { locationId, catalogProductId: card.id, key: item.key, status },
            },
            tx,
          );
          return { status, cardId: card.id } as const;
        },
        { isolationLevel: 'Serializable' },
      );
      if (grouped && result.cardId) importedCards.set(item.sourceHandle, result.cardId);
      summary[result.status]++;
    } catch (error) {
      summary.skipped.push(
        `${item.key} — ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return summary;
}
