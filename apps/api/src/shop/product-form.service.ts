import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { Prisma } from '../generated/prisma/client';
import { AppException, forbidden, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { conflictReason, eanCards, requestReview, validGtin } from './catalog-ean';
import type { CatalogSearchResponse } from './shop.schemas';
import { clientShopOpened, productMarket, requireMarketCountry } from './country-settings';
import { readImageBody } from '../scheduling/photos.service';
import { squarePhoto } from './catalog-media';
import { productFormSchema, type ProductFormInput } from './product-form.schemas';
import { ShopService } from './shop.service';

@Injectable()
export class ProductFormService {
  constructor(
    private readonly db: PrismaService,
    private readonly access: LocationAccessService,
    private readonly shop: ShopService,
  ) {}

  async searchCode(
    m: MembershipContext,
    locationId: string,
    code: string,
    limit: number,
  ): Promise<CatalogSearchResponse> {
    const { products } = await this.shop.search(m, locationId, { q: code, limit });
    if (!validGtin(code)) {
      // The manual catalogue picker also serves older cards with non-GTIN
      // codes. Only their literal codes qualify, never aliases or name hits.
      const legacy = products.filter((p) => p.ean === code || p.matchedEan === code);
      if (legacy.length) return { products: legacy };
      throw new AppException(400, 'INVALID_EAN', 'Invalid GTIN');
    }
    const cards = await eanCards(this.db, code);
    // Keep word results for the existing catalogue picker, but never let a
    // number in a name displace an exact code or resolve an ambiguous scan.
    const exact = await Promise.all(
      cards.map(async (c) => ({
        ...(products.find((p) => p.id === c.id) ?? (await this.shop.get(m, locationId, c.id))),
        matchedEan: c.matchedEan,
      })),
    );
    return {
      products: [...exact, ...products.filter((p) => !cards.some((c) => c.id === p.id))].slice(
        0,
        limit,
      ),
    };
  }

  async settings(m: MembershipContext, locationId: string) {
    const location = await this.access.writable(m, locationId, 'manageShop');
    const rows =
      m.role === 'staff'
        ? []
        : await this.db.product.findMany({
            where: { locationId, status: 'draft' },
            select: { id: true, draftData: true, updatedAt: true },
            orderBy: { updatedAt: 'desc' },
          });
    const clientShop = await clientShopOpened(this.db, location.country);
    return {
      ...(clientShop ? {} : { clientShop }),
      marketVerified: location.marketVerified && clientShop,
      shipping: location.shopFulfillment.includes('shipping'),
      drafts: rows.map((row) => ({
        ...productFormSchema.parse(row.draftData),
        draftId: row.id,
        draftVersion: row.updatedAt.toISOString(),
      })),
    };
  }

  async upload(m: MembershipContext, locationId: string, req: Request) {
    await this.access.writable(m, locationId, 'manageShop');
    const source = await readImageBody(req);
    const photo = await squarePhoto(source.bytes).catch(() => {
      throw new AppException(415, 'UNSUPPORTED_PHOTO', 'Cannot process the image');
    });
    return this.db.photo.create({
      data: {
        locationId,
        staged: true,
        data: new Uint8Array(photo.bytes),
        contentType: photo.type,
        sizeBytes: photo.bytes.length,
      },
      select: { id: true, contentType: true, createdAt: true, sizeBytes: true },
    });
  }

  async preview(m: MembershipContext, locationId: string, id: string) {
    await this.access.writable(m, locationId, 'manageShop');
    const photo = await this.db.photo.findFirst({
      where: { id, locationId, staged: true },
      select: { data: true },
    });
    if (!photo) throw notFound('Photo');
    return { id, uri: 'data:image/jpeg;base64,' + Buffer.from(photo.data).toString('base64') };
  }

  async save(m: MembershipContext, userId: string, locationId: string, form: ProductFormInput) {
    const location = await this.access.writable(m, locationId, 'manageShop');
    if (form.inMarketplace && (!location.marketVerified || !form.inSalonShop)) throw forbidden();
    if (form.courier && !location.shopFulfillment.includes('shipping')) throw forbidden();
    if (
      m.role === 'staff' &&
      (form.status === 'draft' ||
        form.draftId ||
        form.purchasePriceGrosze != null ||
        form.variants.some((v) => v.purchasePriceGrosze != null))
    )
      throw forbidden();
    const { status, draftId, photoIds } = form;
    try {
      const saved = await this.db.$transaction(async (tx) => {
        const previousDraft = draftId
          ? await tx.product.findFirst({ where: { id: draftId, locationId, status: 'draft' } })
          : null;
        if (draftId && !previousDraft) throw notFound('Draft');
        if (previousDraft) {
          // Older clients omit the version. Still detect edits committed while waiting for the lock.
          const expected = form.draftVersion ?? previousDraft.updatedAt.toISOString();
          const [locked] = await tx.$queryRaw<{ updated_at: Date }[]>`
            SELECT updated_at FROM product
            WHERE id=${previousDraft.id}::uuid AND location_id=${locationId}::uuid AND status='draft'
            FOR UPDATE`;
          if (!locked) throw notFound('Draft');
          if (locked.updated_at.toISOString() !== expected)
            throw new AppException(409, 'DRAFT_CHANGED', 'Reload the changed draft');
        }
        const market = await productMarket(tx, locationId, previousDraft);
        if (form.inMarketplace) await requireMarketCountry(tx, market.country);
        let existing = form.catalogProductId
          ? await this.shop.get(m, locationId, form.catalogProductId, tx)
          : null;
        const allowed = existing
          ? (existing.photoIds ?? (existing.photoId ? [existing.photoId] : []))
          : photoIds;
        if (existing && (photoIds.length || existing.offeredHere))
          throw new AppException(409, 'CARD_SHARED', 'Use the existing offer or card photos');
        if (form.variants.some((v) => v.photoId && !allowed.includes(v.photoId)))
          throw notFound('Photo');
        const staged = { locationId, staged: true, id: { in: photoIds } };
        if (photoIds.length && (await tx.photo.count({ where: staged })) !== photoIds.length)
          throw notFound('Photo');

        // Drafts have no public card, barcode reservation or inventory movements.
        if (status === 'draft') {
          const data = {
            ...market,
            locationId,
            status,
            active: false,
            name: form.name,
            priceGrosze: form.priceGrosze ?? 0,
            draftData: { ...form, draftVersion: undefined },
            updatedAt: previousDraft
              ? new Date(Math.max(Date.now(), previousDraft.updatedAt.getTime() + 1))
              : undefined,
          };
          const draft = draftId
            ? await tx.product.update({ where: { id: draftId }, data })
            : await tx.product.create({ data });
          return { status, ids: [draft.id] };
        }
        const codes = [...form.variants, { ean: form.ean, label: null }];
        for (const { ean, label } of codes) {
          if (!ean) continue;
          // PF1 also accepts manually entered variant barcodes. Preserve those
          // identifiers on publication, but never accept them as scanned GTINs.
          if (label === null && !validGtin(ean))
            throw new AppException(400, 'INVALID_EAN', 'Invalid GTIN');
          const matches = await eanCards(tx, ean);
          const found = matches[0];
          const reason =
            !found && (existing || !form.variants.length)
              ? 'unknown'
              : await conflictReason(tx, matches, { ...form, volume: label }, existing?.id);
          if (reason) {
            const decision = await requestReview(tx, location.id, userId, ean, reason, matches, {
              source: 'form',
              name: form.name,
              label,
              description: form.description,
            });
            if (reason !== 'name' || !found) return null;
            if (decision === 'pending') return { status: 'pending' as const, ids: [] };
            if (decision === 'rejected')
              throw new AppException(409, 'EAN_TAKEN', 'Select the existing card');
            if (!existing) {
              existing = await this.shop.get(m, locationId, found.id, tx);
              if (photoIds.length || existing.offeredHere)
                throw new AppException(409, 'CARD_SHARED', 'Use the existing offer or card photos');
            }
          }
          if (found && !existing)
            throw new AppException(409, 'EAN_TAKEN', 'Select the existing card');
        }
        const card =
          existing ??
          (await this.shop.create(
            m,
            locationId,
            {
              name: form.name,
              brand: form.brand,
              description: form.description,
              productType: form.productType,
              category: form.category,
              ean: form.ean,
            },
            tx,
          ));
        if (!existing) {
          for (const [position, id] of photoIds.entries()) {
            const linked = await tx.photo.updateMany({
              where: { ...staged, id },
              data: {
                staged: false,
                position,
                ...(position === 0 ? { catalogProductId: card.id } : { galleryCardId: card.id }),
              },
            });
            if (!linked.count) throw notFound('Photo');
          }
          const codes = form.variants.flatMap((v) => (v.ean ? [v.ean] : []));
          if (codes.length)
            await tx.catalogProduct.update({
              where: { id: card.id },
              data: { variantCodes: codes },
            });
        }

        // Keep the ID of the first row when publishing. All order and hold paths
        // continue locking a single stock row per chosen size.
        const ids: string[] = [];
        for (const v of form.variants.length ? form.variants : [null]) {
          const data = {
            ...market,
            locationId,
            status,
            active: true,
            draftData: Prisma.DbNull,
            catalogProductId: card.id,
            name: v ? card.name + ' · ' + v.label : card.name,
            variantLabel: v?.label,
            sku: v?.sku,
            variantPhotoId: v?.photoId,
            barcode: v ? v.ean : (form.barcode ?? form.ean),
            priceGrosze: v?.priceGrosze ?? form.priceGrosze!,
            purchasePriceGrosze: v ? v.purchasePriceGrosze : form.purchasePriceGrosze,
            stockQuantity: v ? v.stockQuantity : form.stockQuantity,
            lowStockAt: form.lowStockAt,
            supplier: form.supplier,
            compareAtPriceGrosze: form.compareAtPriceGrosze,
            inSalonShop: form.inSalonShop,
            inMarketplace: form.inMarketplace,
            courier: form.courier,
            weightGrams: form.courier ? form.weightGrams : null,
          };
          const row =
            draftId && !ids.length
              ? await tx.product.update({ where: { id: draftId }, data })
              : await tx.product.create({ data });
          ids.push(row.id);
          if (row.stockQuantity)
            await tx.stockMovement.create({
              data: {
                productId: row.id,
                kind: 'correction',
                change: row.stockQuantity,
                quantityAfter: row.stockQuantity,
                createdByUserId: userId,
              },
            });
        }
        return { status, ids };
      });
      if (!saved) throw new AppException(409, 'CATALOG_REVIEW', 'EAN submitted for review');
      return saved;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new AppException(409, 'BARCODE_TAKEN', 'Barcode already in use');
      throw e;
    }
  }
}
