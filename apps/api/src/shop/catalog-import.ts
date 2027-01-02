import type { INestApplicationContext } from '@nestjs/common';
import { z } from 'zod';
import { createProductSchema } from '../booking/products.schemas';
import { ProductsService } from '../booking/products.service';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import { sameText } from '../common/same-text';
import { serializable } from '../common/serializable';
import type { Prisma } from '../generated/prisma/client';
import { membershipPermissions } from '../organizations/permissions';
import { PrismaService } from '../prisma/prisma.service';
import {
  conflictReason,
  eanCards,
  gtinCodes,
  rememberEan,
  requestReview,
  validGtin,
} from './catalog-ean';
import { cardFields, offerFields } from './import-fields';
import { downloadDescription, downloadPhoto } from './catalog-media';
import { createCatalogProductSchema } from './shop.schemas';
import { ShopService } from './shop.service';

const itemSchema = z
  .object({
    key: z.string().trim().min(1).max(200),
    name: createCatalogProductSchema.shape.name,
    brand: createCatalogProductSchema.shape.brand.unwrap().unwrap(),
    category: createCatalogProductSchema.shape.category.unwrap(),
    ean: createCatalogProductSchema.shape.ean.refine(
      (code) => !code || validGtin(code),
      'Неверный EAN',
    ),
    volumeMl: z.number().positive().max(100000).optional(),
    volume: z.string().trim().min(1).max(40).optional(),
    ingredients: z.string().trim().min(1).max(4000).optional(),
    inci: z.string().trim().min(1).max(4000).optional(),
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

function hasChanges<T extends object>(current: T, patch: Partial<T>) {
  return (Object.keys(patch) as (keyof T)[]).some(
    (key) => patch[key] !== undefined && patch[key] !== current[key],
  );
}

function offerBarcode({ barcode, ean }: Item): { value: string | null; codes: string[] } {
  if (!barcode) return { value: null, codes: [] };
  // A hyphen can be part of a salon code. Strip it only when the EAN confirms the GTIN.
  const digits = barcode.replaceAll('-', '');
  const value = ean && gtinCodes(ean).includes(digits) ? digits : barcode;
  const codes = validGtin(value) ? gtinCodes(value) : [value];
  if (value !== barcode) codes.push(barcode);
  return { value, codes };
}

async function findOffer(tx: Tx, locationId: string, item: Item, codes: string[]) {
  const externalRef = 'catalog:' + item.key;
  const byCode = await tx.product.findMany({
    where: {
      locationId,
      status: 'active',
      OR: [{ externalRef }, { barcode: { in: codes } }],
    },
  });
  if (byCode.length > 1) {
    // Two spellings of one GTIN may already be separate products of the salon.
    // The row keeps updating its own one, as long as no code has to move.
    const own = byCode.filter((p) => p.externalRef === externalRef || p.barcode === item.barcode);
    if (own.length === 1 && own[0]!.barcode && codes.includes(own[0]!.barcode)) return own[0];
    throw new Error('Штрихкод и key указывают на разные товары');
  }
  if (byCode[0]) return byCode[0];
  const byName = await tx.product.findMany({
    where: {
      locationId,
      name: sameText(item.name),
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
  const cards = await tx.catalogProduct.findMany({
    where: {
      brand: sameText(item.brand),
      name: sameText(item.name),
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
      const result = await serializable(prisma, async (tx) => {
        const barcode = offerBarcode(item);
        const existing = item.offer
          ? await findOffer(tx, locationId, item, barcode.codes)
          : undefined;
        const identity = {
          name: item.name,
          volume: item.volume ?? (item.volumeMl ? item.volumeMl + ' ml' : null),
          ingredients: item.ingredients ?? item.inci,
          description,
        };
        const matches = item.ean ? await eanCards(tx, item.ean) : [];
        const exact = matches[0];
        const linked = importedId ?? (existing?.variantLabel ? existing.catalogProductId : null);
        const reason = await conflictReason(
          tx,
          matches,
          identity,
          exact ? (linked ?? existing?.catalogProductId) : null,
        );
        if (reason && item.ean) {
          const decision = await requestReview(
            tx,
            locationId,
            userId,
            item.ean,
            reason,
            matches,
            {
              source: 'IMP1',
              key: item.key,
              ...identity,
            },
            options.dryRun,
          );
          if (decision !== 'approved') return { status: 'review', reason } as const;
        }
        const ownership = await offerFields(tx, existing);
        if (existing?.externalRef && existing.externalRef !== 'catalog:' + item.key)
          throw new Error('Штрихкод уже используется другим источником');
        if (existing && !ownership.owns('catalogProductId') && !existing.catalogProductId)
          throw new Error('Салон отвязал карточку');
        // A split legacy import may have one card with a real EAN and one
        // without it. Keep the coded card irrespective of file order.
        const primary =
          grouped && !linked && !exact && !item.ean
            ? await tx.catalogProduct.findFirst({
                where: {
                  ean: { in: siblings.flatMap((s) => (s.ean ? [s.ean] : [])) },
                  createdByLocationId: locationId,
                  offers: {
                    some: {
                      locationId,
                      externalRef: { in: siblings.map((s) => 'catalog:' + s.key) },
                    },
                  },
                },
              })
            : null;
        const match =
          exact ??
          primary ??
          (grouped && linked
            ? { id: linked }
            : await findCard(tx, item, existing?.catalogProductId));
        if (existing?.catalogProductId && existing.catalogProductId !== match?.id) {
          if (
            !ownership.owns('catalogProductId') ||
            !grouped ||
            existing.externalRef !== 'catalog:' + item.key
          )
            throw new Error('Товар уже связан с другой карточкой');
        }
        const current = match ? await shop.get(membership, locationId, match.id, tx) : null;
        if (current && !current.editable && !item.offer)
          throw new Error('Общую карточку нельзя изменить');
        const status = (item.offer ? existing : current) ? 'updated' : 'created';
        if (options.dryRun) return { status, cardId: undefined } as const;

        const managed = await cardFields(tx, current);
        const fields = {
          name:
            (reason === 'name' || importedId || (!grouped && exact?.variantCodes.length)) && current
              ? current.name
              : cardName,
          brand: item.brand,
          category: item.category,
          ean: current?.ean ?? (exact ? undefined : (item.ean ?? undefined)),
          description: description ?? undefined,
        };
        let card = current ?? (await shop.create(membership, locationId, fields, tx));
        const cardPatch = managed.filter(fields);
        const cardChanged = current?.editable && hasChanges(current, cardPatch);
        if (cardChanged)
          card = await shop.update(membership, locationId, current.id, cardPatch, tx);

        // Register only a successfully checked row, never unverified siblings.
        const variantCode = exact?.matchedEan ?? item.ean;
        if (
          grouped &&
          card.editable &&
          managed.owns('ean') &&
          variantCode &&
          !exact?.variantCodes.includes(variantCode)
        )
          await tx.catalogProduct.update({
            where: { id: card.id },
            data: { variantCodes: { push: variantCode } },
          });
        if (item.ean && card.editable)
          await rememberEan(tx, card.id, exact?.matchedEan ?? item.ean, identity);
        let productId: string | undefined;
        if (item.offer) {
          const offer = {
            name: item.name,
            ...(label ? { variantLabel: label, sku: item.key } : {}),
            priceGrosze: item.priceGrosze,
            barcode:
              existing?.barcode && barcode.codes.includes(existing.barcode)
                ? existing.barcode
                : (barcode.value ?? existing?.barcode ?? null),
            externalRef: existing?.externalRef ?? 'catalog:' + item.key,
            catalogProductId: card.id,
            inSalonShop: item.inSalonShop,
            inMarketplace: item.inMarketplace,
          };
          const changes = { ...ownership.forProduct(offer), externalRef: offer.externalRef };
          const importStock =
            ownership.owns('stockQuantity') && ownership.lastFileStock !== item.stock;
          if (!existing) {
            productId = (await products.create(membership, userId, locationId, offer, tx)).id;
          } else {
            productId = existing.id;
            if (
              hasChanges(existing, changes) ||
              (importStock && existing.stockQuantity !== item.stock)
            )
              await products.update(membership, userId, locationId, productId, changes, { tx });
          }
          await ownership.record(
            productId,
            { ...offer, stockQuantity: item.stock },
            { organizationId, actorUserId: userId },
          );
          if (importStock)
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
          managed.owns('photoId') &&
          (!grouped || item.key === siblings[0]!.key || !card.photoId) &&
          (card.editable || !card.photoId)
        ) {
          const previous =
            !cardChanged && card.photoId
              ? await tx.photo.findUnique({ where: { id: card.photoId }, select: { data: true } })
              : null;
          if (!previous || !photo.bytes.equals(previous.data)) {
            const saved = await shop.replacePhoto(
              membership,
              locationId,
              card.id,
              async () => photo,
              tx,
            );
            card.photoId = saved.id;
          }
        }
        if (card.editable)
          await managed.record(card.id, {
            name: card.name,
            brand: card.brand,
            category: card.category,
            ean: card.ean,
            description: card.description,
            photoId: card.photoId,
          });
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
      });
      if (result.status === 'review') {
        summary.skipped.push(`${item.key} — модерация EAN ${item.ean}: ${result.reason}`);
        continue;
      }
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
