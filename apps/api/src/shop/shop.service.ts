import { checkoutOffer, checkoutCompany, sellerForCheckout } from './checkout-seller';
import { HttpStatus, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AppException, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import { hasText } from '../common/same-text';
import type { CatalogProduct, Prisma, Product } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { photoUrl, readOriginalPhoto, type PhotoResponse } from '../scheduling/photos.service';
import { addVerifiedLabels } from './cosmetic-stock';
import { openMarkets } from './country-settings';
import { catalogPage } from './market-catalog';
import { heldQuantities } from './put-aside';
import { buyerMarket, offerWhere, type BuyerMarket } from './offer-visibility';
import { ReservationsService } from './reservations.service';
import type {
  CatalogProductResponse,
  CatalogSearchQuery,
  CatalogSearchResponse,
  CreateCatalogProductInput,
  PublicSalonProductsResponse,
  PublicShopListResponse,
  PublicShopProductResponse,
  PublicShopQuery,
  UpdateCatalogProductInput,
} from './shop.schemas';

/** Task Q3: another card already has this code on the package; its id is in the details. */
const eanTaken = (existingId: string): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'EAN_TAKEN',
    'A card with this EAN is already in the catalogue — offer that one instead',
    [{ path: 'ean', message: existingId }],
  );

/** Task Q3: a card another salon also offers belongs to everyone; only the platform changes it. */
const cardShared = (): AppException =>
  new AppException(
    HttpStatus.FORBIDDEN,
    'CARD_SHARED',
    'Another salon offers this card too, so it may not be changed here',
  );

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';

/** Checkout already scopes the purchase to one location and checks its market. */
export async function marketplaceWhere(
  db: Prisma.TransactionClient,
): Promise<Prisma.ProductWhereInput> {
  const markets = await openMarkets(db);
  return { OR: markets.map((market) => offerWhere(market, 'market')) };
}

/** The salon counts its pieces and has none left (after what clients already put aside). */
const available = (stockQuantity: number | null, held = 0): boolean =>
  stockQuantity === null || stockQuantity - held > 0;

const gallery = { select: { id: true }, orderBy: { position: 'asc' } } as const;
type CardWithPhoto = CatalogProduct & { gallery: { id: string }[]; photo: { id: string } | null };

function media(c: CardWithPhoto) {
  const photoIds = [...(c.photo ? [c.photo.id] : []), ...c.gallery.map((p) => p.id)];
  return {
    ...(c.productType ? { productType: c.productType } : {}),
    ...(photoIds.length ? { photoIds } : {}),
  };
}

function variantFields(p: Product) {
  return {
    ...(p.variantLabel ? { variantLabel: p.variantLabel } : {}),
    ...(p.compareAtPriceGrosze != null &&
    p.compareAtPriceGrosze > p.priceGrosze &&
    p.lowestPrice30dGrosze != null &&
    p.lowestPrice30dGrosze > p.priceGrosze
      ? {
          compareAtPriceGrosze: p.compareAtPriceGrosze,
          lowestPrice30dGrosze: p.lowestPrice30dGrosze,
        }
      : {}),
    ...(p.courier !== null ? { courier: p.courier } : {}),
  };
}
const toCard = (c: CardWithPhoto) => ({
  ...media(c),
  id: c.id,
  name: c.name,
  brand: c.brand,
  ean: c.ean,
  description: c.description,
  category: c.category,
  photoId: c.photo?.id ?? null,
});

type OfferRow = Prisma.ProductGetPayload<{
  include: {
    sellerOffer: typeof checkoutOffer;
    location: {
      select: {
        slug: true;
        name: true;
        city: true;
        addressLine: true;
        shopPaused: true;
        shopFulfillment: true;
        shippingPriceGrosze: true;
        freeShippingFromGrosze: true;
        shippingNote: true;
      };
    };
  };
}>;

const orderable = (p: OfferRow, held: Map<string, number>) =>
  !p.location.shopPaused && available(p.stockQuantity, held.get(p.id));

const toOffer = (
  p: OfferRow,
  held: Map<string, number>,
): PublicShopProductResponse['offers'][number] => ({
  ...variantFields(p),
  ...(p.variantPhotoId ? { variantPhotoId: p.variantPhotoId } : {}),
  checkoutSeller: sellerForCheckout(p.sellerOffer),
  productId: p.id,
  marketOfferId: p.marketOfferId,
  priceGrosze: p.priceGrosze,
  currency: p.currency!,
  available: orderable(p, held),
  fulfillment: p.location.shopFulfillment.filter(
    (method) => method !== 'shipping' || p.courier !== false,
  ),
  shippingPriceGrosze: p.location.shippingPriceGrosze,
  freeShippingFromGrosze: p.location.freeShippingFromGrosze,
  shippingNote: p.location.shippingNote,
  salon: {
    slug: p.location.slug,
    name: p.location.name,
    city: p.location.city,
    addressLine: p.location.addressLine,
  },
});

/** Available first, then compare prices only within a market: the same order everywhere. */
const byOffer =
  (held: Map<string, number>) =>
  (a: OfferRow, b: OfferRow): number =>
    Number(orderable(b, held)) - Number(orderable(a, held)) ||
    a.priceGrosze - b.priceGrosze ||
    a.location.name.localeCompare(b.location.name) ||
    a.id.localeCompare(b.id);

/**
 * Task Q3 (part 1): the platform's shop. One card per product in the catalogue (`CatalogProduct`),
 * the same for everyone; a salon's own `Product` that points to a card is that salon's offer of it,
 * with the salon's price and stock (see ../booking/products.service.ts). Clients see a salon's
 * offers on its booking page ("Produkty salonu") and, when the salon also switched "Sprzedawaj też
 * online w Sklepie" on, in the "Sklep" tab with every other salon offering the same card.
 *
 * Offers expose availability after visit and courier reservations, plus salon fulfillment options.
 */
@Injectable()
export class ShopService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly reservations: ReservationsService,
  ) {}

  // ── The salon's side: the catalogue ─────────────────────

  /**
   * "Wybierz z katalogu": cards whose name or brand has the words, or whose EAN is the code
   * typed or scanned. Everyone in the salon may look (to pick a card for a product).
   */
  async search(
    m: MembershipContext,
    locationId: string,
    query: CatalogSearchQuery,
  ): Promise<CatalogSearchResponse> {
    await this.access.readable(m, locationId);
    const q = query.q?.trim();
    const code = q?.replace(/[\s-]+/g, '');
    const where: Prisma.CatalogProductWhereInput = q
      ? {
          OR: [
            { name: hasText(q) },
            { brand: hasText(q) },
            ...(code && /^\d{8,14}$/.test(code)
              ? [{ ean: code }, { variantCodes: { has: code } }]
              : []),
          ],
        }
      : {};
    const cards = await this.prisma.catalogProduct.findMany({
      where,
      include: this.cardInclude(),
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: query.limit,
    });
    // The card with exactly this code comes first — even when more cards than the limit have the
    // digits in their name and the first page would otherwise leave it out.
    if (
      code &&
      /^\d{8,14}$/.test(code) &&
      !cards.some((c) => c.ean === code || c.variantCodes.includes(code))
    ) {
      const byCode = await this.prisma.catalogProduct.findFirst({
        where: { OR: [{ ean: code }, { variantCodes: { has: code } }] },
        include: this.cardInclude(),
      });
      if (byCode) {
        if (cards.length >= query.limit) cards.pop();
        cards.push(byCode);
      }
    }
    const exact = (c: CardWithPhoto) =>
      code && c.variantCodes.includes(code) ? -1 : code && c.ean === code ? 0 : 1;
    return {
      products: cards
        .sort((a, b) => exact(a) - exact(b) || a.name.localeCompare(b.name))
        .map((c) => ({
          ...this.toCatalogProduct(c, locationId),
          ...(code && c.variantCodes.includes(code) ? { matchedEan: code } : {}),
        })),
    };
  }

  async get(
    m: MembershipContext,
    locationId: string,
    cardId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<CatalogProductResponse> {
    await this.access.readable(m, locationId);
    const card = await db.catalogProduct.findUnique({
      where: { id: cardId },
      include: this.cardInclude(),
    });
    if (!card) throw notFound('CatalogProduct');
    return this.toCatalogProduct(card, locationId);
  }

  /** A new card, made by the salon (owners and managers). The same EAN twice → 409 EAN_TAKEN. */
  async create(
    m: MembershipContext,
    locationId: string,
    input: CreateCatalogProductInput,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<CatalogProductResponse> {
    await this.access.writable(m, locationId, 'manageShop');
    if (input.ean) {
      const existing = await db.catalogProduct.findUnique({
        where: { ean: input.ean },
        select: { id: true },
      });
      if (existing) throw eanTaken(existing.id);
    }
    try {
      const card = await db.catalogProduct.create({
        data: { ...input, createdByLocationId: locationId },
        include: this.cardInclude(),
      });
      return this.toCatalogProduct(card, locationId);
    } catch (error: unknown) {
      if (db === this.prisma && isUniqueViolation(error) && input.ean) {
        const existing = await db.catalogProduct.findUnique({
          where: { ean: input.ean },
          select: { id: true },
        });
        if (existing) throw eanTaken(existing.id);
      }
      throw error;
    }
  }

  /**
   * The salon that made a card changes it while it is the only one offering it (403 CARD_SHARED
   * once another salon offers it; a card of another salon is not found at all).
   */
  async update(
    m: MembershipContext,
    locationId: string,
    cardId: string,
    input: UpdateCatalogProductInput,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<CatalogProductResponse> {
    await this.access.writable(m, locationId, 'manageShop');
    const card = await db.catalogProduct.findUnique({
      where: { id: cardId },
      include: this.cardInclude(),
    });
    if (!card || card.createdByLocationId !== locationId) throw notFound('CatalogProduct');
    if (!this.editable(card, locationId)) throw cardShared();
    if (input.ean && input.ean !== card.ean) {
      const existing = await db.catalogProduct.findUnique({
        where: { ean: input.ean },
        select: { id: true },
      });
      if (existing) throw eanTaken(existing.id);
    }
    const updated = await db.catalogProduct.update({
      where: { id: cardId },
      data: input,
      include: this.cardInclude(),
    });
    return this.toCatalogProduct(updated, locationId);
  }

  /**
   * The card's picture (JPEG, PNG or WebP, at most 3 MB, sent as the body): set by the salon that
   * may change the card, or by any salon offering it while the card has no picture yet — so a
   * shared card gets its first picture from whoever has one. Replaces the old picture.
   */
  async setPhoto(
    m: MembershipContext,
    locationId: string,
    cardId: string,
    req: Request,
  ): Promise<PhotoResponse> {
    return this.replacePhoto(m, locationId, cardId, () => readOriginalPhoto(req));
  }

  async replacePhoto(
    m: MembershipContext,
    locationId: string,
    cardId: string,
    load: () => ReturnType<typeof readOriginalPhoto>,
    transaction?: Prisma.TransactionClient,
  ): Promise<PhotoResponse> {
    await this.access.writable(m, locationId, 'manageShop');
    const checkAccess = async (tx: Prisma.TransactionClient) => {
      const card = await tx.catalogProduct.findUnique({
        where: { id: cardId },
        include: this.cardInclude(),
      });
      if (!card) throw notFound('CatalogProduct');
      const offersHere = card.offers.some((o) => o.locationId === locationId);
      if (!this.editable(card, locationId) && !(offersHere && !card.photo)) {
        if (!offersHere && card.createdByLocationId !== locationId)
          throw notFound('CatalogProduct');
        throw cardShared();
      }
    };
    await checkAccess(transaction ?? this.prisma);
    const { bytes, type } = await load();
    const replace = async (tx: Prisma.TransactionClient) => {
      // A shared card may have gained its first picture while the upload was in flight.
      await tx.$queryRaw`SELECT id FROM catalog_product WHERE id=${cardId}::uuid FOR UPDATE`;
      await checkAccess(tx);
      await tx.photo.deleteMany({ where: { catalogProductId: cardId } });
      return tx.photo.create({
        data: {
          locationId,
          catalogProductId: cardId,
          contentType: type,
          sizeBytes: bytes.length,
          data: new Uint8Array(bytes),
        },
        select: { id: true, contentType: true, sizeBytes: true, createdAt: true },
      });
    };
    const photo = await (transaction ? replace(transaction) : this.prisma.$transaction(replace));
    return {
      id: photo.id,
      url: photoUrl(photo.id),
      contentType: photo.contentType,
      sizeBytes: photo.sizeBytes,
      createdAt: photo.createdAt.toISOString(),
    };
  }

  /** Removes the card's picture — only the salon that may change the card. */
  async removePhoto(m: MembershipContext, locationId: string, cardId: string): Promise<void> {
    await this.access.writable(m, locationId, 'manageShop');
    const card = await this.prisma.catalogProduct.findUnique({
      where: { id: cardId },
      include: this.cardInclude(),
    });
    if (!card || card.createdByLocationId !== locationId) throw notFound('CatalogProduct');
    if (!this.editable(card, locationId)) throw cardShared();
    const result = await this.prisma.photo.deleteMany({ where: { catalogProductId: cardId } });
    if (result.count !== 1) throw notFound('Photo');
  }

  private cardInclude() {
    return {
      gallery,
      photo: { select: { id: true } },
      offers: { where: { active: true }, select: { id: true, locationId: true } },
    } satisfies Prisma.CatalogProductInclude;
  }

  private editable(
    card: CatalogProduct & { offers: { locationId: string }[] },
    locationId: string,
  ): boolean {
    return (
      card.createdByLocationId === locationId &&
      card.offers.every((o) => o.locationId === locationId)
    );
  }

  private toCatalogProduct(
    card: CardWithPhoto & { offers: { id: string; locationId: string }[] },
    locationId: string,
  ): CatalogProductResponse {
    return {
      ...toCard(card),
      sellers: new Set(card.offers.map((o) => o.locationId)).size,
      editable: this.editable(card, locationId),
      offeredHere: card.offers.find((o) => o.locationId === locationId)?.id ?? null,
    };
  }

  // ── The client's side ───────────────────────────────────

  /** "Produkty salonu": what this salon sells to its clients, to pick up at a visit. */
  async salonProducts(slug: string, buyer: BuyerMarket): Promise<PublicSalonProductsResponse> {
    const location = await this.prisma.location.findUnique({
      where: { slug: slug.toLowerCase() },
      select: {
        id: true,
        onlineBookingEnabled: true,
        organization: checkoutCompany,
        country: true,
        currency: true,
        shopPaused: true,
        shopFulfillment: true,
        shippingPriceGrosze: true,
        freeShippingFromGrosze: true,
        shippingNote: true,
      },
    });
    if (!location || !location.onlineBookingEnabled) throw notFound('Salon');
    const market = await buyerMarket(this.prisma, buyer);
    // Keep the terms read above in the same currency even if the salon moves mid-request.
    const products =
      market?.country === location.country && market.currency === location.currency
        ? await this.prisma.product.findMany({
            where: { ...offerWhere(market, 'salon'), locationId: location.id },
            include: {
              sellerOffer: checkoutOffer,
              catalogProduct: { include: { gallery, photo: { select: { id: true } } } },
            },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
          })
        : [];
    // The mobile Market also reads salon lists. Keep all salon products visible there,
    // but always send an explicit flag, even for rows predating the courier setting.
    const published = new Set(
      products.some((p) => p.inMarketplace)
        ? (
            await this.prisma.product.findMany({
              where: { ...offerWhere(market, 'market'), locationId: location.id },
              select: { id: true },
            })
          ).map((p) => p.id)
        : [],
    );
    const held = await this.reservations.heldByProduct(products.map((p) => p.id));
    const free = (p: { id: string; stockQuantity: number | null }) =>
      !location.shopPaused && available(p.stockQuantity, held.get(p.id));
    return {
      currency: location.currency,
      fulfillment: location.shopFulfillment,
      shippingPriceGrosze: location.shippingPriceGrosze,
      freeShippingFromGrosze: location.freeShippingFromGrosze,
      shippingNote: location.shippingNote,
      products: products
        .sort(
          (a, b) =>
            Number(free(b)) - Number(free(a)) ||
            a.name.localeCompare(b.name) ||
            a.id.localeCompare(b.id),
        )
        .map((p) => ({
          ...variantFields(p),
          checkoutSeller: sellerForCheckout(p.sellerOffer, location.organization),
          inMarketplace: published.has(p.id),
          ...(published.has(p.id) ? { marketOfferId: p.marketOfferId } : {}),
          ...(p.catalogProduct ? media(p.catalogProduct) : {}),
          id: p.id,
          name: p.name,
          brand: p.catalogProduct?.brand ?? null,
          priceGrosze: p.priceGrosze,
          available: free(p),
          catalogProductId: p.catalogProductId,
          category: p.catalogProduct?.category ?? null,
          description: p.catalogProduct?.description ?? null,
          photoId: p.variantPhotoId ?? p.catalogProduct?.photo?.id ?? null,
        })),
    };
  }

  /** The compact catalogue and its offer details must use the same stock and seller snapshot. */
  async list(query: PublicShopQuery, buyer: BuyerMarket): Promise<PublicShopListResponse> {
    if (
      query.cursor ||
      query.sort ||
      query.q ||
      query.brand ||
      query.salon ||
      query.available != null ||
      query.minPriceGrosze != null ||
      query.maxPriceGrosze != null
    ) {
      return this.prisma.$transaction(
        async (tx) => {
          const market = await buyerMarket(tx, buyer);
          const { hits, ...summary } = await catalogPage(tx, market, query);
          const result = { ...summary, pageSize: query.pageSize };
          if (!hits.length) return { ...result, products: [] };
          const ids = hits.map((h) => h.offer);
          const cards = await tx.catalogProduct.findMany({
            where: { id: { in: hits.map((h) => h.id) } },
            include: this.publicInclude({
              AND: [offerWhere(market, 'market', query.city), { id: { in: ids } }],
            }),
          });
          const held = await heldQuantities(tx, ids);
          const byId = new Map(cards.map((c) => [c.id, c]));
          const products = hits.map(({ id, sellerCount, offerCount, offer }) => {
            const card = byId.get(id);
            if (!card || card.offers[0]?.id !== offer) throw notFound('Offer');
            return { ...this.toPublicProduct(card, held), sellerCount, offerCount };
          });
          return { ...result, products };
        },
        { isolationLevel: 'RepeatableRead' },
      );
    }

    // Existing apps group all salon offers locally on numbered browsing pages.
    const offers = offerWhere(await buyerMarket(this.prisma, buyer), 'market', query.city);
    // A card is listed while someone has it: the salon counts no pieces, or has some left.
    const inStock: Prisma.ProductWhereInput = {
      AND: [offers, { OR: [{ stockQuantity: null }, { stockQuantity: { gt: 0 } }] }],
    };
    const where: Prisma.CatalogProductWhereInput = {
      offers: { some: inStock },
      ...(query.category ? { category: query.category } : {}),
    };
    // A sale between COUNT and SELECT must not shift the page within this response.
    const [total, cards] = await this.prisma.$transaction(
      [
        this.prisma.catalogProduct.count({ where }),
        this.prisma.catalogProduct.findMany({
          where,
          include: this.publicInclude(offers),
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const held = await this.reservations.heldByProduct(
      cards.flatMap((c) => c.offers.map((o) => o.id)),
    );
    return {
      products: cards.map((c) => this.toPublicProduct(c, held)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** One card of the "Sklep" tab; 404 unless some salon sells it online. */
  async product(cardId: string, buyer: BuyerMarket): Promise<PublicShopProductResponse> {
    // Keep the offer price, size, approval and remaining LOTs in one snapshot.
    return this.prisma.$transaction(
      async (tx) => {
        const selected = await buyerMarket(tx, buyer);
        if (!selected) throw notFound('Product');
        const market = offerWhere(selected, 'market');
        const card = await tx.catalogProduct.findFirst({
          where: { id: cardId, offers: { some: market } },
          include: this.publicInclude(market),
        });
        if (!card) throw notFound('Product');
        const held = await heldQuantities(
          tx,
          card.offers.map((o) => o.id),
        );
        const product = this.toPublicProduct(card, held);
        await addVerifiedLabels(tx, selected.country, product.offers);
        return product;
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  private publicInclude(offerWhere: Prisma.ProductWhereInput) {
    return {
      gallery,
      photo: { select: { id: true } },
      offers: {
        where: offerWhere,
        include: {
          sellerOffer: checkoutOffer,
          location: {
            select: {
              slug: true,
              name: true,
              city: true,
              addressLine: true,
              shopPaused: true,
              shopFulfillment: true,
              shippingPriceGrosze: true,
              freeShippingFromGrosze: true,
              shippingNote: true,
            },
          },
        },
      },
    } satisfies Prisma.CatalogProductInclude;
  }

  private toPublicProduct(
    card: CardWithPhoto & { offers: OfferRow[] },
    held: Map<string, number>,
  ): PublicShopProductResponse {
    const offers = [...card.offers].sort(byOffer(held));
    return {
      ...toCard(card),
      fromPriceGrosze: offers[0]?.priceGrosze ?? 0,
      offers: offers.map((o) => toOffer(o, held)),
    };
  }
}
