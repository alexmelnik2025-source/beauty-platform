import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import { inHundredths } from '../../common/currency';
import type { MembershipContext } from '../../common/request-context';
import type { ShopIntegration, ShopSyncRun, ShopSyncTrigger } from '../../generated/prisma/client';
import { LocationAccessService } from '../../organizations/location-access.service';
import { PrismaService } from '../../prisma/prisma.service';
import { eanCards } from '../catalog-ean';
import { offerFields } from '../import-fields';
import { productMarket } from '../country-settings';
import {
  BASE_DATA_BATCH,
  BASE_PAGE_SIZE,
  BaseApi,
  type BaseListedProduct,
  type BaseProductData,
} from './base-api';
import type {
  BaseImportResultResponse,
  BaseIntegrationResponse,
  BaseOptionsResponse,
  BaseOrderStatusesResponse,
  BaseProductsQuery,
  BaseProductsResponse,
  BaseSyncRunResponse,
  BaseSyncRunsResponse,
  ConfigureBaseInput,
  ConfigureBaseOrdersInput,
  ConnectBaseInput,
  ImportBaseInput,
} from './integrations.schemas';
import { confirmStock, prepareStock, recordGap, stockInputs, stockPlan } from './base-stock';
import { BaseOrdersService } from './base-orders.service';
import { MAX_PRICE } from './feed-parser';
import { SecretBox } from './secret-box';
import { closeRun, importRun, lockConnection, notConnected } from './sync-runs';
import { attachImportedPhotos, type CardPicture } from './product-photos';
import {
  cut,
  normalEan,
  plainText,
  productConflict,
  reviewBaseProduct,
  sellerMarket,
  sellerPreview,
  stockMoved,
  upsertSellerProduct,
} from './seller-products';

const EMPTY_CATALOGUE = 'Base returned an empty catalogue';
const RUN_TIMEOUT_MS = 30 * 60_000;

const staleSettings = () =>
  new AppException(HttpStatus.CONFLICT, 'VERSION_CONFLICT', 'Reload the Base settings');

const notConfigured = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'BASE_NOT_CONFIGURED',
    'Choose the catalogue, price group and warehouse first',
  );

/** The stored token cannot be read with the server's key any more: paste it again. */
const reconnect = (): AppException =>
  new AppException(HttpStatus.CONFLICT, 'BASE_RECONNECT', 'Paste the Base API token again');

const invalidChoice = (path: string, message: string): AppException =>
  new AppException(HttpStatus.UNPROCESSABLE_ENTITY, 'BASE_INVALID_CHOICE', message, [
    { path, message },
  ]);

/** "Synchronizuj teraz" again within a minute: Base allows only so many calls per token. */
const tooSoon = (): AppException =>
  new AppException(
    HttpStatus.CONFLICT,
    'BASE_SYNC_TOO_SOON',
    'The last renewal started less than a minute ago',
  );

function pageFailure(error: unknown): AppException {
  if (
    error instanceof AppException &&
    (error.code === 'BASE_ERROR' || error.code === 'BASE_UNREACHABLE')
  )
    return error;
  // A refused token, disconnect or local failure must stop the run.
  throw error;
}

const toRun = (r: ShopSyncRun): BaseSyncRunResponse => ({
  id: r.id,
  trigger: r.trigger,
  startedAt: r.startedAt.toISOString(),
  finishedAt: r.finishedAt?.toISOString() ?? null,
  checked: r.checked,
  changed: r.changed,
  missing: r.missing,
  errorCode: r.errorCode,
  errorMessage: r.errorMessage,
});

/** Where a product came from in Base: one catalogue, one product id. */
const baseRef = (inventoryId: string, productId: string) => `base:${inventoryId}:${productId}`;

/**
 * Prices in Base are in units of the currency (49.99); the platform counts hundredths. A price of
 * 0 is no price (owner, 25.12.2026).
 */
const toGrosze = (price: number | undefined): number | null =>
  price === undefined || price < 0 || price > MAX_PRICE ? null : inHundredths(price) || null;

/** Missing from the chosen warehouse means zero available, never untracked stock. */
const toStock = (stock: Record<string, number>, warehouseId: string): number =>
  Math.min(100_000, Math.max(0, Math.floor(stock[warehouseId] ?? 0)));

type Configured = ShopIntegration & {
  inventoryId: string;
  priceGroupId: string;
  warehouseId: string;
};

/**
 * Task Q4 (part 1): "Mój sklep" → "Integracje" → "Base (BaseLinker)". The seller pastes its own
 * API token (stored encrypted), chooses one catalogue, price group and warehouse, and ticks the
 * products to import: each becomes the salon's product (its price and stock from Base) joined to
 * the platform card with the same EAN, or to a new card. Nothing is published by itself — only
 * the ticked products, "tylko w salonie" or "też online w Sklepie".
 *
 * Owners and managers only. Part 2: regular renewal of prices and stock, "Synchronizuj teraz", the log.
 * Part 5: products put aside for a visit go back to Base as orders (BaseOrdersService).
 */
@Injectable()
export class ShopIntegrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly base: BaseApi,
    private readonly box: SecretBox,
    private readonly orders: BaseOrdersService,
  ) {}

  async status(m: MembershipContext, locationId: string): Promise<BaseIntegrationResponse> {
    await this.access.writable(m, locationId);
    return this.toStatus(locationId, await this.find(locationId));
  }

  /** Step 1: Base must accept the token (it lists the seller's catalogues) before it is kept. */
  async connect(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: ConnectBaseInput,
  ): Promise<BaseIntegrationResponse> {
    await this.access.writable(m, locationId);
    const previous = await this.find(locationId);
    await this.base.inventories(input.token);
    // Validation waits for Base. A concurrent connect or disconnect must win over a late reply.
    const data = { tokenCiphertext: this.box.seal(input.token), tokenHint: input.token.slice(-4) };
    const [integration] = previous
      ? await this.prisma.$transaction(async (tx) => {
          const updated = await tx.shopIntegration.updateManyAndReturn({
            where: { id: previous.id, tokenCiphertext: previous.tokenCiphertext },
            data,
          });
          // Different accounts can have identical inventory and product numbers.
          if (updated.length && this.box.open(previous.tokenCiphertext) !== input.token) {
            await tx.baseStockOutbox.updateMany({
              where: { integrationId: previous.id, confirmedAt: null },
              data: { integrationId: null },
            });
            await tx.baseStockGap.deleteMany({ where: { integrationId: previous.id } });
          }
          return updated;
        })
      : await this.prisma.shopIntegration.createManyAndReturn({
          data: { locationId, provider: 'base', createdByUserId: userId, ...data },
          skipDuplicates: true,
        });
    if (!integration) throw staleSettings();
    return this.toStatus(locationId, integration);
  }

  /** "Odłącz": the token is forgotten; imported products stay as the salon's own. */
  async disconnect(m: MembershipContext, locationId: string): Promise<BaseIntegrationResponse> {
    await this.access.writable(m, locationId);
    await this.prisma.shopIntegration.deleteMany({ where: { locationId, provider: 'base' } });
    return this.toStatus(locationId, null);
  }

  /** Step 2: catalogues, price groups and warehouses of the seller's Base. */
  async options(m: MembershipContext, locationId: string): Promise<BaseOptionsResponse> {
    const location = await this.access.writable(m, locationId);
    return this.loadOptions(this.token(await this.find(locationId)), location.currency);
  }

  private async loadOptions(token: string, currency: string): Promise<BaseOptionsResponse> {
    const [inventories, priceGroups, warehouses] = await Promise.all([
      this.base.inventories(token),
      this.base.priceGroups(token),
      this.base.warehouses(token),
    ]);
    return {
      inventories,
      priceGroups: priceGroups.map((g) => ({
        ...g,
        matchesSalon: g.currency === currency.toUpperCase(),
      })),
      warehouses,
    };
  }

  async configure(
    m: MembershipContext,
    locationId: string,
    input: ConfigureBaseInput,
  ): Promise<BaseIntegrationResponse> {
    const location = await this.access.writable(m, locationId);
    const previous = await this.find(locationId);
    if (!previous) throw notConnected();
    const options = await this.loadOptions(this.token(previous), location.currency);
    const inventory = options.inventories.find((i) => i.id === input.inventoryId);
    if (!inventory) throw invalidChoice('inventoryId', 'No such catalogue in this Base');
    const group = options.priceGroups.find((g) => g.id === input.priceGroupId);
    if (
      !group ||
      (inventory.priceGroupIds.length > 0 && !inventory.priceGroupIds.includes(group.id))
    ) {
      throw invalidChoice('priceGroupId', 'This price group is not in the chosen catalogue');
    }
    if (!group.matchesSalon) {
      throw invalidChoice('priceGroupId', 'The price group is in another currency than the salon');
    }
    if (
      !options.warehouses.some((w) => w.id === input.warehouseId) ||
      (inventory.warehouseIds.length > 0 && !inventory.warehouseIds.includes(input.warehouseId))
    ) {
      throw invalidChoice('warehouseId', 'This warehouse is not in the chosen catalogue');
    }
    const [integration] = await this.prisma.shopIntegration.updateManyAndReturn({
      where: { id: previous.id, tokenCiphertext: previous.tokenCiphertext },
      data: {
        inventoryId: input.inventoryId,
        priceGroupId: input.priceGroupId,
        warehouseId: input.warehouseId,
        inventoryName: inventory.name,
        ...(input.syncEveryMinutes ? { syncEveryMinutes: input.syncEveryMinutes } : {}),
      },
    });
    if (!integration) throw staleSettings();
    // The differences were with the count of the other warehouse.
    if (
      previous.inventoryId !== integration.inventoryId ||
      previous.warehouseId !== integration.warehouseId
    )
      await this.prisma.baseStockGap.deleteMany({ where: { integrationId: integration.id } });
    return this.toStatus(locationId, integration);
  }

  /** Task Q4 (part 5): the order statuses of the seller's Base. */
  async orderStatuses(
    m: MembershipContext,
    locationId: string,
  ): Promise<BaseOrderStatusesResponse> {
    await this.access.writable(m, locationId);
    const token = this.token(await this.find(locationId));
    return { statuses: await this.base.orderStatuses(token) };
  }

  /**
   * Task Q4 (part 5): "Zamówienia do Base" on or off, with the statuses of new, handed-over and
   * cancelled orders (each must be a status of this Base). Products put aside before stay as
   * they are until the next round sends the waiting ones.
   */
  async configureOrders(
    m: MembershipContext,
    locationId: string,
    input: ConfigureBaseOrdersInput,
  ): Promise<BaseIntegrationResponse> {
    await this.access.writable(m, locationId);
    const integration = this.configured(await this.find(locationId));
    const chosen = {
      newStatusId: input.newStatusId,
      handedStatusId: input.handedStatusId,
      cancelledStatusId: input.cancelledStatusId,
    };
    if (Object.values(chosen).some((id) => id !== null)) {
      const known = new Set(
        (await this.base.orderStatuses(this.token(integration))).map((st) => st.id),
      );
      for (const [path, id] of Object.entries(chosen)) {
        if (id !== null && !known.has(id)) {
          throw invalidChoice(path, 'No such order status in this Base');
        }
      }
    }
    const [updated] = await this.prisma.shopIntegration.updateManyAndReturn({
      where: { id: integration.id, tokenCiphertext: integration.tokenCiphertext },
      data: {
        ordersEnabled: input.enabled,
        orderStatusNewId: chosen.newStatusId,
        orderStatusHandedId: chosen.handedStatusId,
        orderStatusCancelledId: chosen.cancelledStatusId,
      },
    });
    if (!updated) throw staleSettings();
    return this.toStatus(locationId, updated);
  }

  // The previous request may have outlived the connection. In particular,
  // never send the old token on to the next page after a disconnect.
  private async ensureConnected(integration: Configured) {
    const current = await this.prisma.shopIntegration.findFirst({
      where: {
        id: integration.id,
        tokenCiphertext: integration.tokenCiphertext,
        inventoryId: integration.inventoryId,
        warehouseId: integration.warehouseId,
      },
      select: { id: true },
    });
    if (!current) throw notConnected();
  }

  // The group can change after configuration. Check once per import or sync, before writing prices.
  private async priceCurrency(token: string, integration: Configured) {
    await this.ensureConnected(integration);
    const groups = await this.base.priceGroups(token);
    const group = groups.find((g) => g.id === integration.priceGroupId);
    if (!group?.currency) throw invalidChoice('priceGroupId', 'Unknown price group currency');
    return group.currency;
  }

  /** Step 3a: one page of the seller's catalogue, with what the platform already has of it. */
  async products(
    m: MembershipContext,
    locationId: string,
    query: BaseProductsQuery,
  ): Promise<BaseProductsResponse> {
    await this.access.writable(m, locationId);
    const integration = this.configured(await this.find(locationId));
    const listed = await this.base.listProducts(
      this.token(integration),
      integration.inventoryId,
      query.page,
    );
    const refs = listed.map((p) => baseRef(integration.inventoryId, p.id));
    const [preview, reviews] = await Promise.all([
      sellerPreview(this.prisma, locationId, listed, (p) => baseRef(integration.inventoryId, p.id)),
      this.prisma.$queryRaw<{ ref: string; ean: string; name: string }[]>`
        SELECT evidence->>'key' AS ref, ean, evidence->>'name' AS name
        FROM catalog_request
        WHERE location_id = ${locationId} AND status = 'pending' AND reason = 'name'
          AND evidence->>'source' = 'Base' AND evidence->>'key' = ANY(${refs}::text[])`,
    ]);
    // A previous request does not apply after the name or code changes again.
    const reviewKey = (ref: string, ean: string | null, name: string) =>
      JSON.stringify([ref, ean, cut(name, 120)]);
    const pending = new Set(reviews.map((r) => reviewKey(r.ref, r.ean, r.name)));
    return {
      page: query.page,
      hasMore: listed.length >= BASE_PAGE_SIZE,
      // Base may list one product under two keys: the seller ticks it once.
      products: [...new Map(listed.map((p) => [p.id, p])).values()].map((p) => {
        const offer = preview(p);
        const key = reviewKey(baseRef(integration.inventoryId, p.id), offer.ean, p.name);
        return {
          externalId: p.id,
          name: p.name,
          ...offer,
          sku: p.sku,
          priceGrosze: toGrosze(p.prices[integration.priceGroupId]),
          stock: toStock(p.stock, integration.warehouseId),
          ...(pending.has(key) ? { nameReviewPending: true } : {}),
        };
      }),
    };
  }

  /** Step 3b: the ticked products become (or renew) the salon's products. */
  async import(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: ImportBaseInput,
  ): Promise<BaseImportResultResponse> {
    await this.access.writable(m, locationId);
    const integration = this.configured(await this.find(locationId));
    const run = await this.prisma.shopSyncRun.create({
      data: { integrationId: integration.id, trigger: 'import', checked: input.items.length },
    });
    try {
      const result = await importRun.run(
        {
          runId: run.id,
          tokenCiphertext: integration.tokenCiphertext,
          warehouseId: integration.warehouseId,
          inventoryId: integration.inventoryId,
        },
        () => this.importItems(userId, locationId, integration, input),
      );
      await this.finish(run.id, {
        changed: result.created + result.updated,
        missing: result.skipped.filter((s) => s.reason === 'NOT_IN_BASE').length,
      });
      return result;
    } catch (error: unknown) {
      await this.finish(run.id, {}, error);
      throw error;
    }
  }

  private async importItems(
    userId: string,
    locationId: string,
    integration: Configured,
    input: ImportBaseInput,
  ): Promise<BaseImportResultResponse> {
    const token = this.token(integration);
    const before = await this.prisma.product.findMany({
      where: {
        locationId,
        externalRef: {
          in: input.items.map((item) => baseRef(integration.inventoryId, item.externalId)),
        },
      },
      select: { id: true, ...stockInputs },
    });
    const stockBefore = new Map(before.map((p) => [p.id, p]));
    const currency = await this.priceCurrency(token, integration);
    // No usable market in the whole salon: one error before anything is written or reviewed.
    await productMarket(this.prisma, locationId, null, currency);
    const ids = input.items.map((i) => i.externalId);
    const data: BaseProductData[] = [];
    for (let i = 0; i < ids.length; i += BASE_DATA_BATCH) {
      await this.ensureConnected(integration);
      data.push(
        ...(await this.base.productsData(
          token,
          integration.inventoryId,
          ids.slice(i, i + BASE_DATA_BATCH),
        )),
      );
    }
    await this.ensureConnected(integration);
    const byId = new Map(data.map((d) => [d.id, d]));
    const makers = data.some((d) => d.manufacturerId)
      ? await this.base.manufacturers(token)
      : new Map<string, string>();

    const result: BaseImportResultResponse = {
      created: 0,
      updated: 0,
      cardsCreated: 0,
      cardsMatched: 0,
      photosAdded: 0,
      skipped: [],
    };
    const pictures: CardPicture[] = [];
    for (const item of input.items) {
      const product = byId.get(item.externalId);
      if (!product) {
        result.skipped.push({ externalId: item.externalId, reason: 'NOT_IN_BASE' });
        continue;
      }
      const priceGrosze = toGrosze(product.prices[integration.priceGroupId]);
      if (priceGrosze === null) {
        result.skipped.push({ externalId: item.externalId, reason: 'NO_PRICE' });
        continue;
      }
      const name = cut(product.name, 120);
      if (!name) {
        result.skipped.push({ externalId: item.externalId, reason: 'NO_NAME' });
        continue;
      }
      const externalRef = baseRef(integration.inventoryId, product.id);
      const outcome = await upsertSellerProduct(
        this.prisma,
        userId,
        locationId,
        {
          externalRef,
          currency,
          name,
          brand: product.manufacturerId
            ? cut(makers.get(product.manufacturerId) ?? '', 60) || null
            : null,
          ean: product.ean,
          description: plainText(product.description, 2000),
          priceGrosze,
          stockQuantity: toStock(product.stock, integration.warehouseId),
          inSalonShop: item.inSalonShop,
          online: item.online,
          source: 'Base',
        },
        {
          id: integration.id,
          warehouseId: integration.warehouseId,
          stockBefore,
          writesEnabled: this.base.stockWritesEnabled,
        },
      ).catch(productConflict);
      if (typeof outcome === 'string') {
        result.skipped.push({ externalId: item.externalId, reason: outcome });
        continue;
      }
      result[outcome.product] += 1;
      if (outcome.card === 'created') result.cardsCreated += 1;
      if (outcome.card === 'matched') result.cardsMatched += 1;
      if (outcome.card !== 'kept')
        pictures.push({
          catalogProductId: outcome.catalogProductId,
          imageUrl: product.imageUrls[0] ?? null,
        });
    }
    await this.ensureConnected(integration);
    result.photosAdded = await attachImportedPhotos(this.prisma, locationId, pictures);
    const updated = await this.prisma.shopIntegration.updateMany({
      where: {
        id: integration.id,
        tokenCiphertext: integration.tokenCiphertext,
        inventoryId: integration.inventoryId,
        warehouseId: integration.warehouseId,
      },
      data: { lastImportAt: new Date() },
    });
    if (!updated.count) throw notConnected();
    return result;
  }

  /** "Synchronizuj teraz": renews prices and stock of the imported products right away. */
  async syncNow(
    m: MembershipContext,
    userId: string,
    locationId: string,
  ): Promise<BaseSyncRunResponse> {
    await this.access.writable(m, locationId);
    const integration = this.configured(await this.find(locationId));
    if (integration.lastSyncAt && Date.now() - integration.lastSyncAt.getTime() < 60_000) {
      throw tooSoon();
    }
    const run = await this.sync(integration, 'manual', userId);
    if (!run) throw tooSoon();
    return toRun(run);
  }

  /** "Dziennik synchronizacji": the latest imports and renewals, newest first. */
  async runs(m: MembershipContext, locationId: string): Promise<BaseSyncRunsResponse> {
    await this.access.writable(m, locationId);
    const integration = await this.find(locationId);
    if (!integration) return { runs: [] };
    const runs = await this.prisma.shopSyncRun.findMany({
      where: { integrationId: integration.id },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    return { runs: runs.map(toRun) };
  }

  /**
   * The regular renewal (ShopSyncScheduler): every configured integration whose last renewal is
   * older than its `syncEveryMinutes` and that has imported products. Returns how many ran.
   */
  async syncDue(now = new Date()): Promise<number> {
    // A worker can die even during a first import, before there is anything to renew.
    await this.prisma.shopSyncRun.updateMany({
      where: { finishedAt: null, startedAt: { lt: new Date(now.getTime() - RUN_TIMEOUT_MS) } },
      data: { finishedAt: now, errorCode: 'INTERNAL', errorMessage: 'Base run interrupted' },
    });
    const candidates = await this.prisma.shopIntegration.findMany({
      where: {
        provider: 'base',
        inventoryId: { not: null },
        priceGroupId: { not: null },
        warehouseId: { not: null },
      },
    });
    let ran = 0;
    for (const integration of candidates) {
      const due =
        !integration.lastSyncAt ||
        now.getTime() - integration.lastSyncAt.getTime() >= integration.syncEveryMinutes * 60_000;
      if (!due) continue;
      const imported = await this.prisma.product.count({
        where: {
          locationId: integration.locationId,
          externalRef: { startsWith: `base:${integration.inventoryId}:` },
        },
      });
      if (imported === 0) continue;
      try {
        if (await this.sync(this.configured(integration), 'schedule', null, now)) ran += 1;
      } catch (error) {
        if (!(error instanceof AppException && error.code === 'BASE_NOT_CONNECTED')) throw error;
      }
    }
    return ran;
  }

  /** Keep only imported ids. An unread page is never evidence of a deletion. */
  private async readCatalogue(
    integration: Configured,
    token: string,
    runId: string,
    pending: Set<string>,
  ) {
    const found = new Map<string, BaseListedProduct>();
    const missing = new Set<string>();
    const collect = (rows: BaseListedProduct[]) => {
      for (const row of rows) if (pending.delete(row.id)) found.set(row.id, row);
    };
    let error: AppException | undefined;
    let control: string | undefined;
    let previousFailed = false;
    let previousPage: string | undefined;
    for (let page = 1; pending.size; page++) {
      await this.ensureConnected(integration);
      let listed: BaseListedProduct[];
      try {
        listed = await this.base.listProducts(token, integration.inventoryId, page);
      } catch (e) {
        const failure = pageFailure(e);
        error ??= failure;
        if (previousFailed) break;
        previousFailed = true;
        // A small remainder may be entirely on the failed (possibly last) page.
        // Look up those ids directly before trying another page.
        if (control !== undefined && pending.size <= BASE_DATA_BATCH) {
          await this.ensureConnected(integration);
          try {
            collect(await this.base.productsData(token, integration.inventoryId, [...pending]));
          } catch (lookupError) {
            pageFailure(lookupError);
          }
        }
        continue;
      }
      previousFailed = false;
      control ??= listed[0]?.id;
      collect(listed);
      if (listed.length < BASE_PAGE_SIZE) break;
      // Do not loop forever if the provider ignores the page parameter.
      const ids = JSON.stringify(listed.map((p) => p.id));
      if (ids === previousPage) {
        error ??= new AppException(502, 'BASE_ERROR', 'Repeated catalogue page from Base');
        break;
      }
      previousPage = ids;
    }

    // Only a complete scan can establish deletions. A short last page may itself
    // be partial, so check the absent ids alongside one known product.
    if (!error && pending.size) {
      const absent = [...pending];
      const size = control === undefined ? BASE_DATA_BATCH : BASE_DATA_BATCH - 1;
      for (let i = 0; i < absent.length; i += size) {
        await this.ensureConnected(integration);
        const ids = absent.slice(i, i + size);
        try {
          const details = await this.base.productsData(
            token,
            integration.inventoryId,
            control === undefined ? ids : [...ids, control],
          );
          collect(details);
          if (
            control !== undefined &&
            ids.some((id) => pending.has(id)) &&
            !details.some((p) => p.id === control)
          )
            throw new AppException(502, 'BASE_ERROR', 'Incomplete product data from Base');
          for (const id of ids) if (pending.has(id)) missing.add(id);
        } catch (e) {
          const failure = pageFailure(e);
          error ??= failure;
        }
      }
      if (
        control === undefined &&
        !found.size &&
        absent.length > 1 &&
        (error || !(await this.wasEmptyBefore(integration.id, runId)))
      ) {
        missing.clear();
        error ??= new AppException(502, 'BASE_ERROR', EMPTY_CATALOGUE);
      }
    }
    return { found, missing, error };
  }

  /**
   * Renews price (from the chosen price group) and stock (from the chosen warehouse) of every
   * product imported from the chosen catalogue. A product gone from the catalogue gets stock 0
   * (clients see it as not available); its other data stays. Errors go to the log, not out.
   * A product saved for another market is left as it is, and the run says so (OTHER_MARKET).
   */
  private async sync(
    integration: Configured,
    trigger: ShopSyncTrigger,
    userId: string | null,
    now = new Date(),
  ): Promise<ShopSyncRun | null> {
    // Claim the observed interval before retrying orders, across all API workers.
    // Ignore abandoned runs after 30 minutes so a crash cannot block the salon.
    const run = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.shopIntegration.updateMany({
        where: {
          id: integration.id,
          tokenCiphertext: integration.tokenCiphertext,
          lastSyncAt: integration.lastSyncAt,
          runs: {
            none: {
              trigger: { in: ['manual', 'schedule'] },
              finishedAt: null,
              startedAt: { gte: new Date(now.getTime() - RUN_TIMEOUT_MS) },
            },
          },
        },
        data: { lastSyncAt: now },
      });
      if (!claimed.count) return null;
      return tx.shopSyncRun.create({
        data: { integrationId: integration.id, trigger, startedAt: now },
      });
    });
    if (!run) return null;
    const prefix = `base:${integration.inventoryId}:`;
    let checked = 0;
    let changed = 0;
    let missing = 0;
    const otherMarket: string[] = [];
    try {
      // Send orders first so Base already counts their pieces.
      if (trigger === 'manual') {
        await this.orders.retryFailed(integration.locationId);
        await this.orders.push(integration);
      }
      const token = this.token(integration);
      const products = await this.prisma.product.findMany({
        where: { locationId: integration.locationId, externalRef: { startsWith: prefix } },
        select: {
          id: true,
          externalRef: true,
          name: true,
          ...stockInputs,
        },
      });
      const currency = await this.priceCurrency(token, integration);
      const catalogue = await this.readCatalogue(
        integration,
        token,
        run.id,
        new Set(products.map((product) => product.externalRef!.slice(prefix.length))),
      );
      for (const product of products) {
        const id = product.externalRef!.slice(prefix.length);
        const found = catalogue.found.get(id);
        if (!found && !catalogue.missing.has(id)) continue;
        checked += 1;
        const price = found ? toGrosze(found.prices[integration.priceGroupId]) : null;
        const remote = found ? toStock(found.stock, integration.warehouseId) : null;
        if (!found) missing += 1;
        // The network round trip may have taken minutes. Compare with the
        // latest salon values under the same row lock as manual corrections.
        const write = this.prisma.$transaction(async (tx) => {
          const { stockMaster } = await lockConnection(tx, integration.id, {
            runId: run.id,
            warehouseId: integration.warehouseId,
            inventoryId: integration.inventoryId,
            tokenCiphertext: integration.tokenCiphertext,
          });
          await tx.$queryRaw`SELECT id FROM product WHERE id = ${product.id}::uuid FOR UPDATE`;
          const current = await tx.product.findFirst({
            where: {
              id: product.id,
              locationId: integration.locationId,
              externalRef: product.externalRef,
            },
            include: {
              reservations: stockInputs.reservations,
              baseStockOutbox: stockInputs.baseStockOutbox,
            },
          });
          if (!current) return false;
          // A mistyped code is no reason to stop the price and stock of a linked product.
          const ean = normalEan(found?.ean ?? null);
          if (found && ean && current.catalogProductId) {
            const matches = await eanCards(tx, ean);
            const review = await reviewBaseProduct(
              tx,
              integration.locationId,
              userId,
              current,
              matches,
              { ...found, ean, externalRef: baseRef(integration.inventoryId, found.id) },
            );
            if (review === 'blocked') return false;
          }
          const managed = await offerFields(tx, current);
          const plan = found
            ? stockPlan(
                product,
                current,
                { ...integration, stockMaster },
                remote,
                this.base.stockWritesEnabled,
              )
            : {
                stock:
                  stockMaster === 'base' && current.stockQuantity === product.stockQuantity
                    ? 0
                    : current.stockQuantity,
              };
          const stock = plan.stock;
          const regular = current.priceAfterPromotionGrosze ?? current.priceGrosze;
          const changes = {
            ...(price !== null && price !== regular ? { priceGrosze: price } : {}),
            ...(stock !== current.stockQuantity ? { stockQuantity: stock } : {}),
          };
          const data = managed.forProduct(changes);
          const delivery = await prepareStock(tx, plan, remote, this.base.stockWritesEnabled);
          if (remote !== null)
            await recordGap(
              tx,
              product.id,
              integration.id,
              remote,
              data.stockQuantity === undefined ? current.stockQuantity : data.stockQuantity,
              plan.expected,
            );
          if (!Object.keys(data).length) return { changed: false, delivery };
          if (data.priceGrosze !== undefined || data.priceAfterPromotionGrosze !== undefined)
            await sellerMarket(tx, integration.locationId, current, currency);
          await tx.product.update({ where: { id: product.id }, data });
          await managed.record(product.id, changes);
          if (data.stockQuantity !== undefined)
            await stockMoved(tx, product.id, current.stockQuantity, stock, userId, 'Base');
          return { changed: true, delivery };
        });
        const outcome = await write.catch(productConflict);
        if (typeof outcome === 'object') {
          if (outcome.changed) changed += 1;
          if (outcome.delivery && found) {
            await this.ensureConnected(integration);
            await this.base.setStock(
              token,
              integration.inventoryId,
              found.id,
              integration.warehouseId,
              outcome.delivery.target,
            );
            await confirmStock(this.prisma, outcome.delivery.movementIds);
          }
        }
        if (outcome === 'OTHER_MARKET') otherMarket.push(product.name);
      }
      const skipped = otherMarket.length
        ? new AppException(
            HttpStatus.CONFLICT,
            'OTHER_MARKET',
            `Skipped ${otherMarket.length} product(s) saved for another country or currency: ${otherMarket.join(', ')}`,
          )
        : undefined;
      return await this.finish(run.id, { checked, changed, missing }, catalogue.error ?? skipped);
    } catch (error: unknown) {
      return this.finish(run.id, { checked, changed, missing }, error);
    }
  }

  /** The previous renewal also got an empty catalogue from Base. */
  private async wasEmptyBefore(integrationId: string, runId: string): Promise<boolean> {
    const previous = await this.prisma.shopSyncRun.findFirst({
      where: { integrationId, id: { not: runId }, trigger: { in: ['manual', 'schedule'] } },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      select: { errorMessage: true },
    });
    return previous?.errorMessage === EMPTY_CATALOGUE;
  }

  private async finish(
    runId: string,
    counts: { checked?: number; changed?: number; missing?: number },
    error?: unknown,
  ): Promise<ShopSyncRun> {
    const run = await closeRun(this.prisma, runId, counts, error);
    if (!run) throw notConnected();
    return run;
  }

  private find(locationId: string): Promise<ShopIntegration | null> {
    return this.prisma.shopIntegration.findUnique({
      where: { locationId_provider: { locationId, provider: 'base' } },
    });
  }

  private token(integration: ShopIntegration | null): string {
    if (!integration) throw notConnected();
    const token = this.box.open(integration.tokenCiphertext);
    if (!token) throw reconnect();
    return token;
  }

  private configured(integration: ShopIntegration | null): Configured {
    if (!integration) throw notConnected();
    const { inventoryId, priceGroupId, warehouseId } = integration;
    if (!inventoryId || !priceGroupId || !warehouseId) throw notConfigured();
    return { ...integration, inventoryId, priceGroupId, warehouseId };
  }

  private async toStatus(
    locationId: string,
    integration: ShopIntegration | null,
  ): Promise<BaseIntegrationResponse> {
    const [importedProducts, lastRun, failing] = await Promise.all([
      this.prisma.product.count({ where: { locationId, externalRef: { startsWith: 'base:' } } }),
      integration
        ? this.prisma.shopSyncRun.findFirst({
            where: { integrationId: integration.id, finishedAt: { not: null } },
            orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
            select: { errorCode: true },
          })
        : null,
      integration ? this.orders.failing(locationId) : 0,
    ]);
    return {
      connected: integration !== null,
      tokenHint: integration?.tokenHint ?? null,
      tokenReadable: integration ? this.box.open(integration.tokenCiphertext) !== null : false,
      inventoryId: integration?.inventoryId ?? null,
      inventoryName: integration?.inventoryName ?? null,
      priceGroupId: integration?.priceGroupId ?? null,
      warehouseId: integration?.warehouseId ?? null,
      lastImportAt: integration?.lastImportAt?.toISOString() ?? null,
      syncEveryMinutes: integration?.syncEveryMinutes ?? 60,
      lastSyncAt: integration?.lastSyncAt?.toISOString() ?? null,
      lastErrorCode: lastRun?.errorCode ?? null,
      importedProducts,
      orders: {
        enabled: integration?.ordersEnabled ?? false,
        newStatusId: integration?.orderStatusNewId ?? null,
        handedStatusId: integration?.orderStatusHandedId ?? null,
        cancelledStatusId: integration?.orderStatusCancelledId ?? null,
        failing,
      },
    };
  }
}
