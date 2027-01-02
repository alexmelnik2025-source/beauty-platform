import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import type { MembershipContext } from '../common/request-context';
import { sameText } from '../common/same-text';
import type { Prisma, Product } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  clientShopOpened,
  productMarket,
  requireMarketCountry,
  requireMatchingMarket,
  requireSalonSaleMarket,
} from '../shop/country-settings';
import { manualBaseStock, offerFields } from '../shop/import-fields';
import { heldQuantities } from '../shop/put-aside';
import { instantToLocal, localToday } from '../scheduling/time';
import { AppointmentsService } from './appointments.service';
import { landedCosts } from './delivery-cost';
import { creditedStaff, saleStaffSelect, saleStaffView } from './sale-staff';
import { freeStock, lowStock, movement, returnStock, takeStock } from './sale-stock';
import { stockCsv, toOrder } from './stock-csv';
import { receiveOrder } from './stock-orders.service';
import { retaxProducts } from '../reports/sales-tax';
import { finishMarkedShift } from '../reports/settlement';
import { vatHistory } from '../reports/vat';
import type { CsvLocale } from '../reports/visits-csv';
import type {
  AddProductSaleInput,
  CreateProductInput,
  DeliveryInput,
  DeliveryResponse,
  PurchasePricesResponse,
  RestockProductInput,
  StocktakeInput,
  StocktakeResponse,
  WriteOffProductInput,
  StockHistoryResponse,
  ProductListResponse,
  ProductResponse,
  UpdateProductInput,
  VisitProductSalesResponse,
} from './products.schemas';

/** The most pieces a product may have in stock (as in the product form). */
const MAX_STOCK = 100_000;
/** As `purchasePriceGrosze` of a product. */
const MAX_PURCHASE_PRICE = 10_000_000;

/** Serialize single-product changes with sales, orders and visit reservations. */
export async function lockStock(
  tx: Prisma.TransactionClient,
  locationId: string,
  productId: string,
) {
  const [product] = await tx.$queryRaw<Pick<Product, 'id' | 'stockQuantity'>[]>`
    SELECT id, stock_quantity AS "stockQuantity" FROM product
    WHERE id = ${productId}::uuid AND location_id = ${locationId}::uuid AND status = 'active'
    FOR UPDATE`;
  if (!product) throw notFound('Product');
  return product;
}

/** The pieces are there, but clients wait for them: the stock is right, the reservations must go. */
export const productReserved = () =>
  new AppException(
    HttpStatus.CONFLICT,
    'PRODUCT_RESERVED',
    'This product is still reserved for a visit or an open order',
  );

function afterDelivery(stock: number | null, quantity: number) {
  const total = (stock ?? 0) + quantity;
  if (total > MAX_STOCK) {
    throw new AppException(
      HttpStatus.CONFLICT,
      'STOCK_LIMIT',
      `At most ${MAX_STOCK} pieces in stock`,
    );
  }
  return total;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Task 448: only owners and managers see what the salon pays for its products — and a
 * "Specjalista Pro" who manages the shop (deliveries and stocktaking need it).
 */
const seesPurchasePrice = (m: MembershipContext) => m.role !== 'staff' || m.permissions.manageShop;

export const toProduct = (
  p: Product,
  shopLowStockAt: number | null,
  purchasePrice = true,
  held = 0,
): ProductResponse => {
  const effectiveLowStockAt = p.lowStockAt ?? shopLowStockAt;
  return {
    id: p.id,
    ...(p.courier !== null || p.variantLabel
      ? {
          status: p.status,
          variantLabel: p.variantLabel,
          sku: p.sku,
          weightGrams: p.weightGrams,
          compareAtPriceGrosze: p.compareAtPriceGrosze,
          courier: p.courier,
        }
      : {}),
    name: p.name,
    priceGrosze: p.priceGrosze,
    active: p.active,
    stockQuantity: p.stockQuantity,
    lowStockAt: p.lowStockAt,
    effectiveLowStockAt,
    lowStock: lowStock(p.stockQuantity, held, effectiveLowStockAt),
    purchasePriceGrosze: purchasePrice ? p.purchasePriceGrosze : null,
    supplier: p.supplier,
    barcode: p.barcode,
    catalogProductId: p.catalogProductId,
    inSalonShop: p.inSalonShop,
    inMarketplace: p.inMarketplace,
  };
};

/** Task Q3: "Sprzedawaj też online w Sklepie" needs a card in the platform catalogue. */
const marketplaceNeedsCard = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'MARKETPLACE_NEEDS_CARD',
    'A product sold in the "Sklep" tab must have a card in the platform catalogue',
  );

/** Task Q3: a product sold in the "Sklep" tab is also sold on the salon's own page. */
const marketplaceNeedsSalonShop = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'MARKETPLACE_NEEDS_SALON_SHOP',
    'A product sold in the "Sklep" tab must be shown on the salon’s page too (inSalonShop)',
  );

/** Task Q3: the catalogue card the salon points to does not exist. */
const cardNotFound = (): AppException => notFound('CatalogProduct');

/**
 * Task Q3: the rules of an offer — checked on the product as it will be after the change.
 * The "Sklep" tab shows only products with a card that the salon also sells on its own page.
 */
function checkOffer(p: Pick<Product, 'catalogProductId' | 'inSalonShop' | 'inMarketplace'>): void {
  if (p.inMarketplace && !p.catalogProductId) throw marketplaceNeedsCard();
  if (p.inMarketplace && !p.inSalonShop) throw marketplaceNeedsSalonShop();
}

/** Task 520: another product of the salon already has this code. */
const barcodeTaken = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'BARCODE_TAKEN',
    'Another product of the salon has this barcode',
  );

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';

/**
 * Task 394: "Produkty" — the salon's own list of products (pomade, shampoo…) and the ones sold
 * at a visit. A sale keeps the name and the price of that moment. Sales are not part of the
 * visit price, the loyalty points or the discounts; no payment systems.
 *
 * Task 429: a product may count its pieces in stock (`stockQuantity`, null = not counted). A sale
 * takes them away — more than there are is refused (409 OUT_OF_STOCK) — and removing a sale puts
 * them back, both in one transaction with the sale.
 *
 * Task 438: "Dostawa" adds the pieces that arrived to what is in stock in one step, so the owner
 * does not count by hand (and a sale at the same moment is not lost); a product that did not count
 * its pieces starts counting with them.
 *
 * Task 440: every change of the pieces in stock is written down ("Historia magazynu"): a sale, a
 * sale removed, a delivery, a number written by hand — with who and when, in the same transaction.
 *
 * Task 456: "Inwentaryzacja" — the owner counts what is on the shelf and writes the numbers for many
 * products at once; each number that differs is written down as a "stocktake" movement, so the
 * history shows what was missing or extra (a product that did not count its pieces only starts
 * counting: a "correction", as when the number is written by hand). The products are locked while they are changed, so a
 * sale at the same moment is counted before or after, never lost.
 *
 * Task 448: "Cena zakupu" — owners and managers may write what the salon pays for one; a sale keeps
 * it (like the sale price) for the margin in the report. Specialists never see it.
 *
 * Task 462: "Dostawca" — whom the salon orders the product from (free text, everyone in the salon
 * sees it); the stock CSV may be made for one supplier only.
 *
 * Task 520: "Kod kreskowy" — the code on the package, so a product is found by scanning or typing
 * it; one product per code in a salon (409 BARCODE_TAKEN), everyone in the salon sees it.
 *
 * Task 433: with `lowStockAt` the product says "Kończy się" (`lowStock`) once that many pieces or
 * fewer are free after reservations, so the owner orders more in time.
 *
 * Task Q3: a product may be the salon's offer in the platform's shop — `catalogProductId` points
 * to its card in the catalogue (see ../shop), `inSalonShop` shows it to clients on the salon's
 * page ("Produkty salonu"), `inMarketplace` also in the "Sklep" tab of every client (needs the
 * card and inSalonShop: 409 MARKETPLACE_NEEDS_CARD / MARKETPLACE_NEEDS_SALON_SHOP).
 *
 * The list: everyone in the salon reads it (to note a sale), owners and managers change it.
 * Sales: whoever may change the visit (own visits with "changeOwnAppointments", others' with
 * "manageAllAppointments"), and only on a visit that took place.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly appointments: AppointmentsService,
    private readonly audit: AuditService,
  ) {}

  async list(m: MembershipContext, locationId: string): Promise<ProductListResponse> {
    const location = await this.access.readable(m, locationId);
    const products = await this.prisma.product.findMany({
      where: { locationId, status: 'active' },
      orderBy: [{ active: 'desc' }, { name: 'asc' }, { id: 'asc' }],
    });
    const seesPurchase = seesPurchasePrice(m);
    const [manualStock, vat, sold, inWork, held, clientShop] = await Promise.all([
      seesPurchase ? manualBaseStock(this.prisma, products) : null,
      // Of the owner's VAT settings only the rate, and only with the purchase prices it belongs to.
      seesPurchase ? vatHistory(this.prisma, locationId) : null,
      this.sold30Days(locationId),
      this.inWork30Days(locationId),
      heldQuantities(
        this.prisma,
        products.map((p) => p.id),
      ),
      clientShopOpened(this.prisma, location.country),
    ]);
    const permille = vat?.(localToday(Date.now(), location.timezone)).products.permille;
    return {
      ...(vat ? { productVatPercent: permille == null ? null : permille / 10 } : {}),
      ...(clientShop ? {} : { clientShop }),
      products: products.map((p) => ({
        ...toProduct(p, location.shopLowStockAt, seesPurchase, held.get(p.id)),
        ...(manualStock && p.externalRef?.startsWith('base:')
          ? { baseStockMode: manualStock.has(p.id) ? ('manual' as const) : ('base' as const) }
          : {}),
        ...(!clientShop
          ? { canPublishToMarket: false }
          : p.courier !== null
            ? { canPublishToMarket: location.marketVerified }
            : {}),
      })),
      sold30Days: [...sold]
        .map(([productId, quantity]) => ({ productId, quantity }))
        .sort((a, b) => a.productId.localeCompare(b.productId)),
      inWork30Days: inWork,
      reserved: [...held]
        .map(([productId, quantity]) => ({ productId, quantity }))
        .sort((a, b) => a.productId.localeCompare(b.productId)),
    };
  }

  /** N70 "W pracy": pieces taken for work in the last 30 days and not taken back. */
  private async inWork30Days(locationId: string) {
    const rows = await this.prisma.stockInternalUse.groupBy({
      by: ['productId'],
      where: {
        locationId,
        productId: { not: null },
        cancelledAt: null,
        createdAt: { gte: new Date(Date.now() - 30 * DAY_MS) },
      },
      _sum: { quantity: true },
      orderBy: { productId: 'asc' },
    });
    return rows.map((r) => ({ productId: r.productId!, quantity: r._sum.quantity ?? 0 }));
  }

  /** Task 461: how fast each product sells — pieces sold at the visits of the last 30 days, up to now. */
  private async sold30Days(locationId: string): Promise<Map<string, number>> {
    const now = new Date();
    const sold = await this.prisma.productSale.groupBy({
      by: ['productId'],
      where: {
        locationId,
        productId: { not: null },
        OR: [
          { appointment: { startAt: { gte: new Date(now.getTime() - 30 * DAY_MS), lte: now } } },
          {
            appointmentId: null,
            createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS), lte: now },
          },
        ],
      },
      _sum: { quantity: true },
    });
    const out = new Map<string, number>();
    for (const s of sold) {
      if (s.productId !== null && (s._sum.quantity ?? 0) > 0) {
        out.set(s.productId, s._sum.quantity ?? 0);
      }
    }
    return out;
  }

  /**
   * Task 436: the list as a CSV for ordering from the supplier (owners and managers).
   * Task 462: with `supplier`, only that supplier's products (any letter case).
   * Task 469: with `onlyToOrder`, only the products to order; each line says how many were sold in
   * the last 30 days.
   */
  async stockCsv(
    m: MembershipContext,
    locationId: string,
    locale: CsvLocale,
    supplier?: string,
    onlyToOrder = false,
  ): Promise<{ csv: string; fileName: string }> {
    const location = await this.access.writable(m, locationId, 'manageShop');
    const products = await this.prisma.product.findMany({
      where: {
        locationId,
        status: 'active',
        ...(supplier ? { supplier: sameText(supplier) } : {}),
      },
      orderBy: [{ active: 'desc' }, { name: 'asc' }, { id: 'asc' }],
    });
    const day = instantToLocal(Date.now(), location.timezone).date;
    const [sold, held] = await Promise.all([
      this.sold30Days(locationId),
      heldQuantities(
        this.prisma,
        products.map((p) => p.id),
      ),
    ]);
    const lines = products
      .map((p) => ({
        ...toProduct(p, location.shopLowStockAt, true, held.get(p.id)),
        freeQuantity: freeStock(p.stockQuantity, held.get(p.id)),
        lowStockAt: p.lowStockAt ?? location.shopLowStockAt,
        sold30Days: sold.get(p.id) ?? 0,
      }))
      .filter((l) => !onlyToOrder || toOrder(l));
    return {
      csv: stockCsv(lines, locale),
      fileName: `stock-${location.slug}-${day}.csv`,
    };
  }

  async create(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: CreateProductInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<ProductResponse> {
    const location = await this.access.writable(m, locationId, 'manageShop');
    checkOffer({
      catalogProductId: input.catalogProductId ?? null,
      inSalonShop: input.inSalonShop ?? false,
      inMarketplace: input.inMarketplace ?? false,
    });
    return toProduct(
      await this.writeProduct(transaction, async (tx) => {
        if (input.catalogProductId) await this.cardExists(tx, input.catalogProductId);
        const market = await productMarket(tx, locationId);
        if (input.inMarketplace) await requireMarketCountry(tx, market.country);
        const product = await tx.product.create({ data: { ...input, locationId, ...market } });
        if (product.stockQuantity !== null && product.stockQuantity > 0) {
          await movement(
            tx,
            product.id,
            'correction',
            product.stockQuantity,
            product.stockQuantity,
            userId,
          );
        }
        return product;
      }),
      location.shopLowStockAt,
    );
  }

  async update(
    m: MembershipContext,
    userId: string,
    locationId: string,
    productId: string,
    { expectedStockQuantity, baseStockMode, ...input }: UpdateProductInput,
    catalogImport?: { tx: Prisma.TransactionClient },
  ): Promise<ProductResponse> {
    const location = await this.access.writable(m, locationId, 'manageShop');
    return this.writeProduct(catalogImport?.tx, async (tx) => {
      // Task 622: locked, so a sale at the same moment does not make the correction wrong.
      await tx.$queryRaw`SELECT id FROM product WHERE id = ${productId}::uuid FOR UPDATE`;
      const before = await tx.product.findFirst({
        where: { id: productId, locationId, status: 'active' },
      });
      if (!before) throw notFound('Product');
      if (expectedStockQuantity !== undefined && expectedStockQuantity !== before.stockQuantity)
        throw new AppException(
          HttpStatus.CONFLICT,
          'STOCK_CHANGED',
          'Stock changed while editing',
          undefined,
          {
            changedProducts: [
              {
                productId,
                expectedQuantity: expectedStockQuantity,
                currentQuantity: before.stockQuantity,
              },
            ],
          },
        );
      const fromBase = before.externalRef?.startsWith('base:');
      if (baseStockMode && !fromBase)
        throw new AppException(
          HttpStatus.CONFLICT,
          'NOT_BASE_PRODUCT',
          'This product is not linked to Base',
        );
      if (before.courier !== null && input.inMarketplace && !location.marketVerified)
        throw forbidden();
      if (input.inMarketplace) await requireMarketCountry(tx, location.country);
      if (input.priceGrosze !== undefined || input.purchasePriceGrosze !== undefined)
        await productMarket(tx, locationId, before);
      checkOffer({ ...before, ...input });
      if (input.catalogProductId && input.catalogProductId !== before.catalogProductId) {
        await this.cardExists(tx, input.catalogProductId);
      }
      const after = Object.keys(input).length
        ? await tx.product.update({
            where: { id: productId, locationId, status: 'active' },
            data:
              !catalogImport &&
              before.priceAfterPromotionGrosze !== null &&
              input.priceGrosze !== undefined &&
              input.priceGrosze !== before.priceGrosze
                ? { ...input, priceAfterPromotionGrosze: null, compareAtPriceGrosze: null }
                : input,
          })
        : before;
      // IMP1 uses this same writer. Only a salon edit relinquishes import
      // ownership, under the product lock and in the same transaction.
      if (!catalogImport && before.externalRef) {
        const managed = await offerFields(tx, before, after, baseStockMode === 'base');
        // From now on the count in Base decides, whatever was moved here before.
        if (baseStockMode === 'base')
          await tx.baseStockOutbox.updateMany({
            where: { productId, confirmedAt: null },
            data: { confirmedAt: new Date() },
          });
        // Legacy clients do not send an expected count. For checked edits
        // enforce the choice under the lock even if sync was just resumed.
        if (
          fromBase &&
          managed.followedStock &&
          expectedStockQuantity !== undefined &&
          before.stockQuantity !== after.stockQuantity &&
          baseStockMode !== 'manual'
        )
          throw new AppException(
            HttpStatus.CONFLICT,
            'BASE_STOCK_CONFIRMATION_REQUIRED',
            'Confirm stopping Base stock updates',
          );
        await managed.record(
          productId,
          {},
          { organizationId: m.organizationId, actorUserId: userId },
        );
      }
      // Task 440: a number written by hand (a sale at the same moment is its own movement).
      if (input.stockQuantity !== undefined && after.stockQuantity !== before.stockQuantity) {
        await movement(
          tx,
          productId,
          'correction',
          (after.stockQuantity ?? 0) - (before.stockQuantity ?? 0),
          after.stockQuantity,
          userId,
        );
      }
      const held = await heldQuantities(tx, [after.id]);
      return toProduct(after, location.shopLowStockAt, true, held.get(after.id));
    });
  }

  /** The catalogue importer commits the card, offer and inventory count together. */
  private async writeProduct<T>(
    transaction: Prisma.TransactionClient | undefined,
    write: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await (transaction ? write(transaction) : this.prisma.$transaction(write));
    } catch (error: unknown) {
      throw isUniqueViolation(error) ? barcodeTaken() : error;
    }
  }

  /** Task Q3: the card must exist before a product may point to it. */
  private async cardExists(tx: Prisma.TransactionClient, catalogProductId: string): Promise<void> {
    const card = await tx.catalogProduct.findUnique({
      where: { id: catalogProductId },
      select: { id: true },
    });
    if (!card) throw cardNotFound();
  }

  async restock(
    m: MembershipContext,
    userId: string,
    locationId: string,
    productId: string,
    input: RestockProductInput,
  ): Promise<ProductResponse> {
    const location = await this.access.writable(m, locationId, 'manageShop');
    return this.prisma.$transaction(async (tx) => {
      const before = await lockStock(tx, locationId, productId);
      const after = await tx.product.update({
        where: { id: before.id },
        data: { stockQuantity: afterDelivery(before.stockQuantity, input.quantity) },
      });
      await movement(
        tx,
        productId,
        'delivery',
        input.quantity,
        after.stockQuantity,
        userId,
        null,
        undefined,
        after.purchasePriceGrosze === null ? null : after.purchasePriceGrosze * input.quantity,
      );
      const held = await heldQuantities(tx, [after.id]);
      return toProduct(after, location.shopLowStockAt, true, held.get(after.id));
    });
  }

  /** Task 456: "Inwentaryzacja" — the pieces counted on the shelf replace what was written. */
  async stocktake(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: StocktakeInput,
  ): Promise<StocktakeResponse> {
    await this.access.writable(m, locationId, 'manageShop');
    const result = await this.prisma.$transaction((tx) =>
      this.applyStocktake(tx, userId, locationId, input),
    );
    const { products } = await this.list(m, locationId);
    return { ...result, products };
  }

  /** An imported inventory snapshot is a stocktake even for the first count. */
  async applyStocktake(
    tx: Prisma.TransactionClient,
    userId: string,
    locationId: string,
    input: StocktakeInput,
    firstCount: 'correction' | 'stocktake' = 'correction',
  ) {
    const ids = input.counts.map((c) => c.productId);
    await tx.$queryRaw`SELECT id FROM product WHERE id = ANY(${ids}::uuid[]) AND location_id = ${locationId}::uuid ORDER BY id FOR UPDATE`;
    const found = await tx.product.findMany({
      where: { id: { in: ids }, locationId, status: 'active' },
    });
    if (found.length !== ids.length) throw notFound('Product');
    const before = new Map(found.map((p) => [p.id, p.stockQuantity]));
    const stockBefore = (id: string) => before.get(id.toLowerCase()) ?? null;
    const changedProducts = input.counts.flatMap(({ productId, expectedQuantity }) => {
      const currentQuantity = stockBefore(productId);
      return expectedQuantity !== undefined && expectedQuantity !== currentQuantity
        ? [{ productId, expectedQuantity, currentQuantity }]
        : [];
    });
    if (changedProducts.length) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'STOCK_CHANGED',
        'Stock changed while counting',
        undefined,
        { changedProducts },
      );
    }
    let changed = 0;
    let missingPieces = 0;
    let extraPieces = 0;
    for (const { productId, quantity } of input.counts) {
      const was = stockBefore(productId);
      if (was === quantity) continue;
      await tx.product.update({ where: { id: productId }, data: { stockQuantity: quantity } });
      const change = quantity - (was ?? 0);
      // A product that did not count its pieces only starts counting: no difference to show.
      await movement(
        tx,
        productId,
        was === null ? firstCount : 'stocktake',
        change,
        quantity,
        userId,
      );
      changed += 1;
      if (was !== null && change < 0) missingPieces -= change;
      if (was !== null && change > 0) extraPieces += change;
    }
    return { changed, missingPieces, extraPieces };
  }

  /**
   * Task 475: "Przyjmij dostawę" — the pieces of the whole order added in one transaction, each
   * as a "delivery" in "Historia magazynu" (as task 438 for one product). The products are locked
   * while they are changed, so a sale at the same moment is counted before or after, never lost.
   * More than 100000 in stock for any of them → 409 STOCK_LIMIT and nothing is changed.
   */
  async delivery(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: DeliveryInput,
  ): Promise<DeliveryResponse> {
    const location = await this.access.writable(m, locationId, 'manageShop');
    const currency = input.currency ?? location.currency;
    const foreign = currency !== location.currency;
    const ids = input.items.map((c) => c.productId);
    const priced = input.items.some((item) => item.unitPriceGrosze != null);
    if (foreign ? priced && input.exchangeRate === undefined : input.exchangeRate !== undefined)
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Check the rate', [
        {
          path: 'exchangeRate',
          message: foreign ? 'Write the rate of that day' : 'The same currency has no rate',
        },
      ]);
    const costs = landedCosts(
      input.items.map(({ quantity, unitPriceGrosze = null }) => ({ quantity, unitPriceGrosze })),
      input.shippingGrosze ?? 0,
      input.exchangeRate ?? 1,
    );
    const unitCosts = costs.map((cost, i) =>
      cost === null ? null : Math.round(cost / input.items[i]!.quantity),
    );
    const tooMuch = unitCosts.findIndex((cost) => cost !== null && cost > MAX_PURCHASE_PRICE);
    if (tooMuch >= 0)
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Check the price', [
        { path: `items.${tooMuch}.unitPriceGrosze`, message: 'Too much for one piece' },
      ]);
    let pieces = 0;
    await this.prisma.$transaction(async (tx) => {
      if (input.orderId) await receiveOrder(tx, locationId, input.orderId, input.items);
      await tx.$queryRaw`SELECT id FROM product WHERE id = ANY(${ids}::uuid[]) AND location_id = ${locationId}::uuid ORDER BY id FOR UPDATE`;
      const found = await tx.product.findMany({
        where: { id: { in: ids }, locationId, status: 'active' },
      });
      if (found.length !== ids.length) throw notFound('Product');
      const before = new Map(found.map((p) => [p.id, p]));
      const { id: deliveryId } = await tx.stockDelivery.create({
        data: {
          locationId,
          supplier: input.supplier ?? null,
          currency,
          exchangeRate: foreign ? (input.exchangeRate ?? null) : null,
          shippingGrosze: input.shippingGrosze ?? null,
          orderId: input.orderId ?? null,
          createdByUserId: userId,
        },
      });
      for (const [i, item] of input.items.entries()) {
        const { productId, quantity } = item;
        const product = before.get(productId.toLowerCase())!;
        const after = afterDelivery(product.stockQuantity, quantity);
        const unitCostGrosze = unitCosts[i]!;
        // The newest price is the purchase price of the product, as the owner would write it.
        const repriced = unitCostGrosze !== null && unitCostGrosze !== product.purchasePriceGrosze;
        if (repriced) await productMarket(tx, locationId, product);
        await tx.product.update({
          where: { id: productId },
          data: {
            stockQuantity: after,
            ...(repriced ? { purchasePriceGrosze: unitCostGrosze } : {}),
          },
        });
        // Without a price of its own a delivery keeps the one the product has at this moment.
        const costGrosze =
          costs[i] ??
          (product.purchasePriceGrosze === null ? null : product.purchasePriceGrosze * quantity);
        const movementId = await movement(
          tx,
          productId,
          'delivery',
          quantity,
          after,
          userId,
          null,
          undefined,
          costGrosze,
        );
        await tx.stockDeliveryLine.create({
          data: {
            deliveryId,
            movementId,
            productId,
            name: product.name,
            quantity,
            unitPriceGrosze: item.unitPriceGrosze ?? null,
            unitCostGrosze,
            lotCode: item.lotCode ?? null,
            expiresOn: item.expiresOn ? new Date(item.expiresOn) : null,
          },
        });
        pieces += quantity;
      }
    });
    const { products } = await this.list(m, locationId);
    return { products: input.items.length, pieces, list: products };
  }

  /** Task 443: "Odpis" — pieces used in the salon, damaged or lost, taken from the stock in one step. */
  async writeOff(
    m: MembershipContext,
    userId: string,
    locationId: string,
    productId: string,
    input: WriteOffProductInput,
  ): Promise<ProductResponse> {
    const location = await this.access.writable(m, locationId, 'manageShop');
    return this.prisma.$transaction(async (tx) => {
      const { id, stockQuantity } = await lockStock(tx, locationId, productId);
      if (stockQuantity === null) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'NOT_COUNTED',
          'The salon does not count the pieces of this product',
        );
      }
      const held = await heldQuantities(tx, [id]);
      if (stockQuantity < input.quantity) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'OUT_OF_STOCK',
          `Only ${stockQuantity} in stock`,
        );
      }
      if (stockQuantity - (held.get(id) ?? 0) < input.quantity) throw productReserved();
      const after = await tx.product.update({
        where: { id },
        data: { stockQuantity: stockQuantity - input.quantity },
      });
      await movement(
        tx,
        productId,
        'write_off',
        -input.quantity,
        after.stockQuantity,
        userId,
        input.note || null,
      );
      return toProduct(after, location.shopLowStockAt, true, held.get(after.id));
    });
  }

  /** N72: what one piece cost in the last deliveries that had a price, and how it changed. */
  async purchasePrices(
    m: MembershipContext,
    locationId: string,
    productId: string,
  ): Promise<PurchasePricesResponse> {
    const location = await this.access.writable(m, locationId, 'manageShop');
    const product = await this.prisma.product.findFirst({
      where: { id: productId, locationId, status: 'active' },
      select: { id: true },
    });
    if (!product) throw notFound('Product');
    const lines = await this.prisma.stockDeliveryLine.findMany({
      where: { productId, unitPriceGrosze: { not: null }, unitCostGrosze: { not: null } },
      include: { delivery: true },
      orderBy: [{ delivery: { createdAt: 'desc' } }, { id: 'desc' }],
      take: 51,
    });
    return {
      currency: location.currency,
      prices: lines.slice(0, 50).map((line, i) => {
        const cost = line.unitCostGrosze!;
        const earlier = lines[i + 1]?.unitCostGrosze;
        return {
          id: line.id,
          at: line.delivery.createdAt.toISOString(),
          date: instantToLocal(line.delivery.createdAt.getTime(), location.timezone).date,
          supplier: line.delivery.supplier,
          quantity: line.quantity,
          unitPriceGrosze: line.unitPriceGrosze!,
          priceCurrency: line.delivery.currency,
          exchangeRate: line.delivery.exchangeRate?.toNumber() ?? null,
          unitCostGrosze: cost,
          changePercent: earlier ? Math.round(((cost - earlier) * 1000) / earlier) / 10 : null,
        };
      }),
    };
  }

  /** Task 440: "Historia magazynu" — the last 100 changes of the pieces in stock, newest first. */
  async stockHistory(
    m: MembershipContext,
    locationId: string,
    productId: string,
  ): Promise<StockHistoryResponse> {
    const location = await this.access.writable(m, locationId, 'manageShop');
    const product = await this.prisma.product.findFirst({
      where: { id: productId, locationId, status: 'active' },
      select: { id: true },
    });
    if (
      !product &&
      !(await this.prisma.archivedStockProduct.findFirst({
        where: { id: productId, locationId },
        select: { id: true },
      }))
    )
      throw notFound('Product');
    const rows = await this.prisma.stockMovement.findMany({
      // A concurrent removal may have moved the history since the check above.
      where: {
        OR: [
          { productId, product: { locationId } },
          { archivedProductId: productId, archivedProduct: { locationId } },
        ],
      },
      include: {
        internalUse: {
          select: { id: true, cancelledAt: true, staff: { select: { displayName: true } } },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    const userIds = [
      ...new Set(rows.flatMap((r) => (r.createdByUserId ? [r.createdByUserId] : []))),
    ];
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((u) => [u.id, u.name]));
    return {
      movements: rows.map((r) => {
        const local = instantToLocal(r.createdAt.getTime(), location.timezone);
        return {
          id: r.id,
          kind: r.kind,
          change: r.change,
          quantityAfter: r.quantityAfter,
          at: r.createdAt.toISOString(),
          date: local.date,
          time: local.time,
          byName: (r.createdByUserId && names.get(r.createdByUserId)) || null,
          note: r.note,
          ...(r.internalUse
            ? {
                internalUse: {
                  id: r.internalUse.id,
                  staffName: r.internalUse.staff?.displayName ?? null,
                  cancelled: r.internalUse.cancelledAt !== null,
                },
              }
            : {}),
        };
      }),
    };
  }

  /** Removes a product from the list; its past sales keep their name and price. */
  async remove(m: MembershipContext, locationId: string, productId: string): Promise<void> {
    await this.access.writable(m, locationId, 'manageShop');
    await this.prisma.$transaction(async (tx) => {
      const { id } = await lockStock(tx, locationId, productId);
      const held = await heldQuantities(tx, [id]);
      if (held.has(id)) throw productReserved();
      // Keep the journal independent of the live offer, its barcode and its balances.
      const snapshot = await tx.product.findUniqueOrThrow({
        where: { id },
        select: {
          id: true,
          locationId: true,
          name: true,
          priceGrosze: true,
          purchasePriceGrosze: true,
          supplier: true,
        },
      });
      await tx.archivedStockProduct.create({ data: snapshot });
      await tx.stockMovement.updateMany({
        where: { productId: id },
        data: { productId: null, archivedProductId: id },
      });
      await tx.product.delete({ where: { id } });
    });
  }

  async sales(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<VisitProductSalesResponse> {
    await this.appointments.visible(m, userId, locationId, appointmentId);
    return this.view(appointmentId, m, userId);
  }

  async setUsedProduct(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    productId: string,
    used: boolean,
  ): Promise<VisitProductSalesResponse> {
    await this.appointments.changeable(m, userId, locationId, appointmentId);
    await this.prisma.$transaction(async (tx) => {
      const [visit] = await tx.$queryRaw<
        { status: string }[]
      >`SELECT status::text FROM appointment WHERE id=${appointmentId}::uuid AND location_id=${locationId}::uuid FOR UPDATE`;
      if (visit?.status !== 'completed' && visit?.status !== 'confirmed')
        throw new AppException(
          HttpStatus.CONFLICT,
          'NOT_COMPLETED',
          'Products can only be marked on confirmed or completed visits',
        );
      if (used) {
        const product = await tx.product.findFirst({
          where: { id: productId, locationId, active: true },
          select: { id: true },
        });
        if (!product) throw notFound('Product');
        await tx.visitUsedProduct.createMany({
          data: [{ appointmentId, productId }],
          skipDuplicates: true,
        });
      } else {
        await tx.visitUsedProduct.deleteMany({ where: { appointmentId, productId } });
      }
    });
    return this.view(appointmentId, m, userId);
  }

  private async validateChoice(
    tx: Prisma.TransactionClient,
    locationId: string,
    saleStaffId: string | null,
    allowInactive = false,
  ) {
    if (
      saleStaffId !== null &&
      !(await tx.staffMember.findFirst({
        where: { id: saleStaffId, locationId, active: allowInactive ? undefined : true },
        select: { id: true },
      }))
    )
      throw notFound('Staff member');
  }

  private recordChoice(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    userId: string,
    saleId: string,
    previousStaffId: string | null,
    saleStaffId: string | null,
  ) {
    return this.audit.record(
      {
        organizationId: m.organizationId,
        actorUserId: userId,
        action: 'product_sale.staff_changed',
        entityType: 'product_sale',
        entityId: saleId,
        metadata: { previousStaffId, saleStaffId },
      },
      tx,
    );
  }

  async changeSaleStaff(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    saleId: string,
    saleStaffId: string | null,
  ): Promise<VisitProductSalesResponse> {
    if (m.role !== 'owner') throw forbidden();
    await this.access.readable(m, locationId);
    await this.prisma.$transaction(async (tx) => {
      // Serialize with hand-over and removal. The appointment and its payment stay untouched.
      const [visit] = await tx.$queryRaw<{ staff_id: string }[]>`
        SELECT staff_id FROM appointment WHERE id = ${appointmentId}::uuid AND location_id = ${locationId}::uuid FOR UPDATE`;
      if (!visit) throw notFound('Appointment');
      const sale = await tx.productSale.findFirst({
        where: { id: saleId, locationId, appointmentId },
        include: { reservation: { select: { recommendedById: true } } },
      });
      if (!sale) throw notFound('Product sale');
      const restoring =
        sale.withoutStaff &&
        (saleStaffId === visit.staff_id || saleStaffId === sale.reservation?.recommendedById);
      await this.validateChoice(tx, locationId, saleStaffId, restoring);
      const previous = sale.withoutStaff ? null : (sale.saleStaffId ?? visit.staff_id);
      if (previous === saleStaffId) return;
      await tx.productSale.update({
        where: { id: saleId },
        data: { saleStaffId, withoutStaff: saleStaffId === null },
      });
      await this.recordChoice(tx, m, userId, saleId, previous, saleStaffId);
    });
    return this.view(appointmentId, m, userId);
  }

  async addSale(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    input: AddProductSaleInput,
    reservationId?: string,
  ): Promise<VisitProductSalesResponse> {
    if (input.saleStaffId !== undefined && m.role !== 'owner') throw forbidden();
    const visit = await this.saleVisit(m, userId, locationId, appointmentId);
    await this.prisma.$transaction((tx) =>
      this.sellAtVisit(tx, m, userId, locationId, appointmentId, input, reservationId),
    );
    await finishMarkedShift(this.prisma, m, userId, visit);
    return this.view(appointmentId, m, userId);
  }

  /** The visit a product can be sold at by this member. */
  async saleVisit(m: MembershipContext, userId: string, locationId: string, appointmentId: string) {
    const visit = await this.appointments.changeable(m, userId, locationId, appointmentId);
    if (visit.status !== 'completed') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'NOT_COMPLETED',
        'Products can be sold only at a visit marked as "came"',
      );
    }
    return visit;
  }

  /** One product added to the bill of the visit; the caller checked who may (`saleVisit`). */
  async sellAtVisit(
    tx: Prisma.TransactionClient,
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    input: AddProductSaleInput,
    reservationId?: string,
  ): Promise<string> {
    // Task 622: the visit and the product are read again under row locks, so a parallel
    // "did not come" or a stocktake that starts counting the product cannot slip in between.
    const [current] = await tx.$queryRaw<
      { status: string; staff_id: string; product_tax_rate: number | null }[]
    >`
      SELECT status::text AS status, staff_id, product_tax_rate FROM appointment WHERE checkout_method IS NULL AND id = ${appointmentId}::uuid FOR UPDATE`;
    if (current?.status !== 'completed') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'NOT_COMPLETED',
        'Products can be sold only at a visit marked as "came"',
      );
    }
    await tx.$queryRaw`SELECT id FROM product WHERE id = ${input.productId}::uuid AND location_id = ${locationId}::uuid FOR UPDATE`;
    const product = await tx.product.findFirst({
      where: { id: input.productId, locationId, active: true },
    });
    if (!product) throw notFound('Product');
    // A reservation already agreed the price in the product's original market.
    if (!reservationId)
      requireMatchingMarket(product, await requireSalonSaleMarket(tx, locationId));
    if (!product.country || !product.currency)
      throw new AppException(409, 'MARKET_UNAVAILABLE', 'Unknown product market');
    if (input.saleStaffId !== undefined)
      await this.validateChoice(tx, locationId, input.saleStaffId);
    let recommendedById: string | null = null;
    let reservedPrice: number | undefined;
    if (reservationId) {
      const claim = await tx.productReservation.updateMany({
        where: {
          id: reservationId,
          appointmentId,
          locationId,
          productId: product.id,
          status: 'reserved',
          quantity: input.quantity,
        },
        data: { status: 'handed' },
      });
      if (claim.count !== 1)
        throw new AppException(
          HttpStatus.CONFLICT,
          'NOT_RESERVED',
          'This product is no longer waiting for the client',
        );
      const reservation = await tx.productReservation.findUniqueOrThrow({
        where: { id: reservationId },
      });
      reservedPrice = reservation.unitPriceGrosze;
      recommendedById = reservation.recommendedById;
    }
    const stockTaken = await takeStock(tx, product, input.quantity, userId, reservationId);
    const sale = await tx.productSale.create({
      data: {
        locationId,
        appointmentId,
        saleStaffId: input.saleStaffId === undefined ? recommendedById : input.saleStaffId,
        withoutStaff: input.saleStaffId === null,
        productId: product.id,
        name: product.name,
        quantity: input.quantity,
        country: product.country,
        currency: product.currency,
        marketSource: 'product',
        unitPriceGrosze: reservedPrice ?? product.priceGrosze,
        unitCostGrosze: product.purchasePriceGrosze,
        stockTaken,
        createdByUserId: userId,
      },
    });
    if (input.saleStaffId !== undefined)
      await this.recordChoice(
        tx,
        m,
        userId,
        sale.id,
        recommendedById ?? current.staff_id,
        input.saleStaffId,
      );
    if (reservationId)
      await tx.productReservation.update({
        where: { id: reservationId },
        data: { saleId: sale.id },
      });
    await retaxProducts(tx, appointmentId, current.product_tax_rate);
    return sale.id;
  }

  async removeSale(
    m: MembershipContext,
    userId: string,
    locationId: string,
    appointmentId: string,
    saleId: string,
  ): Promise<VisitProductSalesResponse> {
    const appointment = await this.appointments.changeable(m, userId, locationId, appointmentId);
    await this.prisma.$transaction(async (tx) => {
      const [visit] = await tx.$queryRaw<
        {
          checkout_method: string | null;
          bonus_product_grosze: number;
          paid_at: Date | null;
          product_tax_rate: number | null;
        }[]
      >`
        SELECT checkout_method,bonus_product_grosze, paid_at, product_tax_rate FROM appointment WHERE id = ${appointmentId}::uuid FOR UPDATE`;
      if (visit?.checkout_method || visit?.bonus_product_grosze)
        throw new AppException(
          HttpStatus.CONFLICT,
          'VISIT_ALREADY_PAID',
          'Refund the bonus payment before removing products',
        );
      const sale = await tx.productSale.findFirst({
        where: { id: saleId, appointmentId, locationId },
      });
      if (!sale) throw notFound('Product sale');
      if (
        visit?.paid_at &&
        sale.createdAt <= visit.paid_at &&
        (await tx.loyaltyTransaction.count({
          where: { appointmentId, type: 'earn', reversedBy: null },
        }))
      )
        throw new AppException(
          HttpStatus.CONFLICT,
          'VISIT_ALREADY_PAID',
          'Refund the payment before removing products that earned cashback',
        );
      // Serialize the return and the restored hold with sales. Unlink before
      // DELETE, which otherwise clears the only reference to this handover.
      if (sale.productId) {
        await lockStock(tx, locationId, sale.productId);
        const handed = await tx.productReservation.findFirst({
          where: { saleId, appointmentId, locationId, productId: sale.productId, status: 'handed' },
          select: { id: true },
        });
        await returnStock(tx, sale, userId, handed?.id);
        if (handed)
          await tx.productReservation.update({
            where: { id: handed.id },
            data: { saleId: null, status: 'reserved' },
          });
      }
      const result = await tx.productSale.deleteMany({
        where: { id: saleId, appointmentId, locationId },
      });
      if (result.count !== 1) throw notFound('Product sale');
      await retaxProducts(tx, appointmentId, visit?.product_tax_rate ?? null);
    });
    await finishMarkedShift(this.prisma, m, userId, appointment);
    return this.view(appointmentId, m, userId);
  }

  private async view(
    appointmentId: string,
    m: MembershipContext,
    userId: string,
  ): Promise<VisitProductSalesResponse> {
    const sales = await this.prisma.productSale.findMany({
      where: { appointmentId },
      include: {
        saleStaff: { select: saleStaffSelect },
        appointment: { select: { staff: { select: saleStaffSelect } } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const rows = sales.map((s) => ({
      id: s.id,
      ...saleStaffView(creditedStaff(s, s.appointment?.staff ?? null), m, userId),
      productId: s.productId,
      name: s.name,
      quantity: s.quantity,
      unitPriceGrosze: s.unitPriceGrosze,
      totalGrosze: s.quantity * s.unitPriceGrosze,
    }));
    const used = await this.prisma.visitUsedProduct.findMany({
      where: { appointmentId },
      select: { productId: true },
      orderBy: { productId: 'asc' },
    });
    return {
      ...(used.length ? { usedProductIds: used.map((p) => p.productId) } : {}),
      sales: rows,
      totalGrosze: rows.reduce((sum, r) => sum + r.totalGrosze, 0),
    };
  }
}
