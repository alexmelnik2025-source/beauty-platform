import { HttpStatus, Injectable } from '@nestjs/common';
import { movement } from '../../booking/sale-stock';
import { AppException, notFound } from '../../common/app-exception';
import type { MembershipContext } from '../../common/request-context';
import type { Prisma } from '../../generated/prisma/client';
import { LocationAccessService } from '../../organizations/location-access.service';
import { PrismaService } from '../../prisma/prisma.service';
import { BaseApi } from './base-api';
import type { BaseStockResponse, ResolveGapInput } from './base-counts.schemas';
import { unclear } from './base-stock';
import { stockMoved } from './seller-products';
import { notConnected } from './sync-runs';

const QUEUE = 50;
const DONE = 10;

const onShelf = (stock: number | null, gap: number) => Math.max(0, (stock ?? 0) - gap);

/** N67 "Base": who counts the goods, what waits to be sent and which counts differ. */
@Injectable()
export class BaseCountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly base: BaseApi,
  ) {}

  async read(m: MembershipContext, locationId: string): Promise<BaseStockResponse> {
    await this.access.writable(m, locationId);
    return this.toResponse(locationId);
  }

  async setMaster(
    m: MembershipContext,
    locationId: string,
    master: 'base' | 'vibni',
  ): Promise<BaseStockResponse> {
    await this.access.writable(m, locationId);
    await this.prisma.$transaction(async (tx) => {
      // Waits for a renewal that is writing a product by the earlier choice.
      const [changed] = await tx.shopIntegration.updateManyAndReturn({
        where: { locationId, provider: 'base' },
        data: { stockMaster: master },
      });
      if (!changed) throw notConnected();
      // Base would take over its counts at the next renewal without a word.
      if (master === 'base' && (await tx.baseStockGap.count({ where: this.open(locationId) })))
        throw new AppException(
          HttpStatus.CONFLICT,
          'BASE_STOCK_DIFFERENCES',
          'Choose the right count of each product first',
        );
    });
    return this.toResponse(locationId);
  }

  /** "Wybierz": the person says whose count is right. A repeated request finds nothing to do. */
  async resolve(
    m: MembershipContext,
    userId: string,
    locationId: string,
    productId: string,
    input: ResolveGapInput,
  ): Promise<BaseStockResponse> {
    await this.access.writable(m, locationId);
    await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM product
        WHERE id = ${productId}::uuid AND location_id = ${locationId}::uuid FOR UPDATE`;
      if (!locked) throw notFound('Product');
      const product = await tx.product.findUniqueOrThrow({
        where: { id: productId },
        select: {
          stockQuantity: true,
          externalRef: true,
          baseStockGap: { include: { integration: true } },
          baseStockOutbox: {
            where: { confirmedAt: null },
            include: { movement: { select: { change: true, quantityAfter: true } } },
          },
        },
      });
      const { stockQuantity: stock, baseStockGap: row } = product;
      if (!row || stock === null) return;
      const counted = onShelf(stock, row.gap);
      if (stock !== input.vibni || counted !== input.base)
        throw new AppException(HttpStatus.CONFLICT, 'STOCK_CHANGED', 'The counts have changed');

      const { integration, remote } = row;
      const connection = { id: integration.id, warehouseId: integration.warehouseId ?? '' };
      const closed = product.baseStockOutbox.filter((x) =>
        unclear(x, connection, product.externalRef, remote),
      );
      await tx.baseStockOutbox.updateMany({
        where: { movementId: { in: closed.map((x) => x.movementId) } },
        data: { confirmedAt: new Date(), settled: true },
      });
      if (input.use === 'base') {
        await tx.product.update({ where: { id: productId }, data: { stockQuantity: counted } });
        await stockMoved(tx, productId, stock, counted, userId, 'Base');
      } else {
        // The salon's count stays; Base is to get the difference with the other movements.
        const id = await movement(tx, productId, 'correction', 0, stock, userId, 'VIBNI → Base');
        await tx.baseStockOutbox.updateMany({
          where: { movementId: id },
          data: { change: row.gap },
        });
      }
      await tx.baseStockGap.delete({ where: { productId } });
    });
    return this.toResponse(locationId);
  }

  private open(locationId: string) {
    return {
      product: { locationId, stockQuantity: { not: null } },
    } satisfies Prisma.BaseStockGapWhereInput;
  }

  private async toResponse(locationId: string): Promise<BaseStockResponse> {
    const integration = await this.prisma.shopIntegration.findUnique({
      where: { locationId_provider: { locationId, provider: 'base' } },
      select: { stockMaster: true },
    });
    if (!integration) throw notConnected();
    const mine = { product: { locationId }, settled: false };
    const waitingRows = { ...mine, confirmedAt: null };
    const list = (where: Prisma.BaseStockOutboxWhereInput, take: number) =>
      this.prisma.baseStockOutbox.findMany({
        where,
        include: { product: { select: { name: true } }, movement: true },
        orderBy: { movementId: 'desc' },
        take,
      });
    const [waiting, pending, done, gaps] = await Promise.all([
      this.prisma.baseStockOutbox.count({ where: waitingRows }),
      list(waitingRows, QUEUE),
      list({ ...mine, confirmedAt: { not: null } }, DONE),
      this.prisma.baseStockGap.findMany({
        where: this.open(locationId),
        include: { product: { select: { name: true, stockQuantity: true } } },
        orderBy: [{ product: { name: 'asc' } }, { productId: 'asc' }],
      }),
    ]);
    return {
      master: integration.stockMaster,
      sending: this.base.stockWritesEnabled,
      waiting,
      queue: [...pending, ...done].map((row) => ({
        id: row.movementId,
        productId: row.productId,
        name: row.product.name,
        kind: row.movement.kind,
        change: row.change ?? row.movement.change,
        at: row.movement.createdAt.toISOString(),
        status: !row.confirmedAt
          ? ('waiting' as const)
          : row.attemptedAt || row.reservationId
            ? ('sent' as const)
            : ('inBase' as const),
        attempts: row.attempts,
        baseBefore: row.baseBefore,
        target: row.target,
      })),
      differences: gaps.map((row) => ({
        productId: row.productId,
        name: row.product.name,
        vibni: row.product.stockQuantity!,
        base: onShelf(row.product.stockQuantity, row.gap),
        checkedAt: row.checkedAt.toISOString(),
      })),
    };
  }
}
