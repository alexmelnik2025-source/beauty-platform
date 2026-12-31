import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { safeError } from '../../common/safe-error';
import type { Request } from 'express';
import { AppException, notFound } from '../../common/app-exception';
import { inHundredths } from '../../common/currency';
import type { MembershipContext } from '../../common/request-context';
import { APP_CONFIG, type AppConfig } from '../../config/config';
import { LocationAccessService } from '../../organizations/location-access.service';
import { PrismaService } from '../../prisma/prisma.service';
import { cardIdsByEan } from '../catalog-ean';
import { productMarket } from '../country-settings';
import { detectFeed, MAX_FEED_ROWS, MAX_STOCK, parseFeed, type FeedRow } from './feed-parser';
import type {
  FeedImportResultResponse,
  FeedPreviewResponse,
  ImportFeedInput,
} from './feed.schemas';
import { attachImportedPhotos, type CardPicture } from './product-photos';
import { cut, normalEan, plainText, productConflict, upsertSellerProduct } from './seller-products';

/** The largest file a seller may send. */
export const MAX_FEED_BYTES = 10 * 1024 * 1024;

export { MAX_FEED_ROWS } from './feed-parser';

/** A sent file is kept this long for the seller to tick and import from it. */
const KEEP_MS = 24 * 60 * 60_000;

const FEED_TYPES =
  /^(text\/(csv|plain|xml|tab-separated-values)|application\/(xml|rss\+xml|atom\+xml|csv|vnd\.ms-excel|octet-stream))\b/i;

const tooLarge = (): AppException =>
  new AppException(
    HttpStatus.PAYLOAD_TOO_LARGE,
    'FEED_TOO_LARGE',
    `The file may be at most ${MAX_FEED_BYTES / 1024 / 1024} MB and ${MAX_FEED_ROWS} products`,
  );

const unsupported = (): AppException =>
  new AppException(
    HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    'UNSUPPORTED_FEED',
    'Send the file itself: CSV or XML (Google Merchant, Ceneo)',
  );

const empty = (): AppException =>
  new AppException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'FEED_EMPTY',
    'No product with a name and an id was found in the file',
  );

/**
 * Text of the file: UTF-16 with its mark (Excel's "Unicode text"), UTF-8, or Windows-1250 (Polish
 * Excel's CSV) or what the XML itself declares when it is not valid UTF-8.
 */
export function decodeFeed(bytes: Buffer): string {
  const mark = bytes.toString('hex', 0, 2);
  if (mark === 'fffe') return new TextDecoder('utf-16le').decode(bytes);
  if (mark === 'feff') return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const declared = /^\s*<\?xml[^>]*\sencoding\s*=\s*["']([\w-]+)["']/.exec(
      bytes.toString('latin1', 0, 300),
    )?.[1];
    if (declared && !/^utf-?8$/i.test(declared)) {
      try {
        return new TextDecoder(declared).decode(bytes);
      } catch {
        // An encoding nobody knows: the usual one.
      }
    }
    return new TextDecoder('windows-1250').decode(bytes);
  }
}

function checkCsvSize(text: string): void {
  // Bound work before building cells. Shopify picture rows and WooCommerce parents
  // are not products, so allow extra source lines in these exports.
  let lines = 0;
  for (let start = 0; start < text.length;) {
    const newline = text.indexOf('\n', start);
    const end = newline < 0 ? text.length : newline;
    const line = text.slice(start, end);
    if (Buffer.byteLength(line) >= 1024 * 1024) {
      throw new AppException(413, 'FEED_TOO_LARGE', 'Each CSV line must be smaller than 1 MB');
    }
    if (line.trim() && ++lines > 100_000) {
      throw new AppException(413, 'FEED_TOO_LARGE', 'Split the CSV into smaller files');
    }
    start = end + 1;
  }
}

async function readFeedBody(req: Request): Promise<Buffer> {
  if (!FEED_TYPES.test(req.headers['content-type'] ?? '')) throw unsupported();
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_FEED_BYTES) throw tooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_FEED_BYTES) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** null = no price; 0 is none too: nothing is imported as free (owner, 25.12.2026). */
const hundredths = (row: FeedRow): number | null => inHundredths(row.price ?? 0) || null;

const toGrosze = (row: FeedRow, salonCurrency: string): number | null =>
  row.currency !== null && row.currency !== salonCurrency.toUpperCase() ? null : hundredths(row);

/**
 * Task Q4 (part 3): "Integracje" → "Importuj z pliku" for sellers without Base: the seller sends
 * its product file (Google Merchant XML, Ceneo XML, CSV), sees what was read, ticks products and
 * imports them the same way as from Base (joined to the platform card by EAN, nothing published
 * by itself). The file is kept for a day. Owners and managers only.
 */
@Injectable()
export class ShopFeedService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.config.OUTBOX_POLL_MS <= 0) return;
    const sweep = () => {
      void this.removeExpired().catch((error: unknown) =>
        Logger.error('Failed to remove expired shop feeds', safeError(error), ShopFeedService.name),
      );
    };
    sweep();
    this.timer = setInterval(sweep, 60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async removeExpired(locationId?: string): Promise<void> {
    await this.prisma.shopFeedUpload.deleteMany({
      where: { locationId, createdAt: { lte: new Date(Date.now() - KEEP_MS) } },
    });
  }

  async upload(
    m: MembershipContext,
    userId: string,
    locationId: string,
    req: Request,
  ): Promise<FeedPreviewResponse> {
    const location = await this.access.writable(m, locationId);
    const text = decodeFeed(await readFeedBody(req));
    if (detectFeed(text) === 'csv') checkCsvSize(text.replace(/\r\n?/g, '\n'));
    const parsed = parseFeed(text);
    if (parsed.rows.length === 0) throw empty();
    // Reading the request may take minutes. The guard saw membership at the start.
    const upload = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.shopFeedUpload.create({
        data: {
          locationId,
          format: parsed.format,
          rows: parsed.rows as unknown as object[],
          unreadable: parsed.unreadable,
          createdByUserId: userId,
        },
        select: { id: true },
      });
      const active = await tx.membership.findFirst({
        where: {
          id: m.membershipId,
          userId,
          organizationId: m.organizationId,
          status: 'active',
          OR: [{ role: 'owner' }, { role: 'manager', locations: { some: { locationId } } }],
        },
        select: { id: true },
      });
      if (!active) throw notFound('Location');
      return saved;
    });
    await this.removeExpired(locationId);
    const refs = parsed.rows.map((r) => `feed:${r.key}`);
    const [imported, cardOf] = await Promise.all([
      this.prisma.product.findMany({
        where: { locationId, externalRef: { in: refs } },
        select: { id: true, externalRef: true, catalogProductId: true },
      }),
      cardIdsByEan(
        this.prisma,
        parsed.rows.map((r) => normalEan(r.ean)),
      ),
    ]);
    const byRef = new Map(imported.map((p) => [p.externalRef, p]));
    return {
      feedId: upload.id,
      format: parsed.format,
      unreadable: parsed.unreadable,
      products: parsed.rows.map((r) => {
        const mine = byRef.get(`feed:${r.key}`);
        const ean = normalEan(r.ean);
        return {
          key: r.key,
          name: r.name,
          ean,
          sku: r.sku,
          brand: r.brand,
          priceGrosze: toGrosze(r, location.currency),
          currency: r.currency,
          stock: r.stock,
          imageUrl: r.imageUrl,
          importedProductId: mine?.id ?? null,
          catalogProductId: mine?.catalogProductId ?? cardOf(ean),
        };
      }),
    };
  }

  async import(
    m: MembershipContext,
    userId: string,
    locationId: string,
    feedId: string,
    input: ImportFeedInput,
  ): Promise<FeedImportResultResponse> {
    const location = await this.access.writable(m, locationId);
    const upload = await this.prisma.shopFeedUpload.findFirst({
      where: { id: feedId, locationId, createdAt: { gt: new Date(Date.now() - KEEP_MS) } },
    });
    if (!upload) {
      await this.prisma.shopFeedUpload.deleteMany({
        where: { id: feedId, locationId, createdAt: { lte: new Date(Date.now() - KEEP_MS) } },
      });
      throw notFound('Feed');
    }
    // No usable market in the whole salon: one error before anything is written.
    await productMarket(this.prisma, locationId, null, location.currency);
    const rows = new Map((upload.rows as unknown as FeedRow[]).map((r) => [r.key, r]));
    const result: FeedImportResultResponse = {
      created: 0,
      updated: 0,
      cardsCreated: 0,
      cardsMatched: 0,
      photosAdded: 0,
      skipped: [],
    };
    const pictures: CardPicture[] = [];
    for (const item of input.items) {
      const row = rows.get(item.key);
      if (!row) {
        result.skipped.push({ key: item.key, reason: 'NOT_IN_FEED' });
        continue;
      }
      const priceGrosze = toGrosze(row, location.currency);
      if (priceGrosze === null) {
        result.skipped.push({
          key: item.key,
          reason: row.priceUnclear
            ? 'PRICE_UNCLEAR'
            : hundredths(row) === null
              ? 'NO_PRICE'
              : 'OTHER_CURRENCY',
        });
        continue;
      }
      const outcome = await upsertSellerProduct(this.prisma, userId, locationId, {
        externalRef: `feed:${row.key}`,
        currency: location.currency,
        name: cut(row.name, 120),
        brand: row.brand ? cut(row.brand, 60) || null : null,
        ean: normalEan(row.ean),
        description: plainText(row.description, 2000),
        priceGrosze,
        stockQuantity: row.stock === null ? null : Math.min(MAX_STOCK, row.stock),
        inSalonShop: item.inSalonShop,
        online: item.online,
        source: 'Plik',
      }).catch(productConflict);
      if (typeof outcome === 'string') {
        result.skipped.push({ key: item.key, reason: outcome });
        continue;
      }
      result[outcome.product] += 1;
      if (outcome.card === 'created') result.cardsCreated += 1;
      if (outcome.card === 'matched') result.cardsMatched += 1;
      pictures.push({ catalogProductId: outcome.catalogProductId, imageUrl: row.imageUrl });
    }
    result.photosAdded = await attachImportedPhotos(this.prisma, locationId, pictures);
    return result;
  }
}
