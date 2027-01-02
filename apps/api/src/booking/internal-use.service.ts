import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import type { Prisma } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { instantToLocal, localToday, zonedToInstant } from '../scheduling/time';
import { pricingSettings } from '../shop/country-settings';
import { heldQuantities } from '../shop/put-aside';
import type {
  InternalUseInput,
  InternalUseResult,
  InternalUsesResponse,
} from './internal-use.schemas';
import { lockStock, productReserved, toProduct } from './products.service';
import { movement, refuseExpired } from './sale-stock';

const withStaff = { staff: { select: { displayName: true } } } as const;
type Use = Prisma.StockInternalUseGetPayload<{ include: typeof withStaff }>;

const nextMonth = (month: string) => {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, '0')}`;
};

/**
 * N70 "Do pracy": a piece leaves the shelf for work. It is the same count as everything else
 * (`Product.stockQuantity`), so it is gone from every shop at once and Base learns about it like
 * about a sale. What it cost is written down at that moment and is the cost of materials — once:
 * the delivery that brought it is never counted as a second expense (N45–N46).
 */
@Injectable()
export class InternalUseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
  ) {}

  async take(
    m: MembershipContext,
    userId: string,
    locationId: string,
    productId: string,
    { quantity, staffId = null }: InternalUseInput,
  ): Promise<InternalUseResult> {
    const location = await this.access.writable(m, locationId, 'manageShop');
    const { use, product } = await this.prisma.$transaction(async (tx) => {
      const { id, stockQuantity } = await lockStock(tx, locationId, productId);
      if (stockQuantity === null)
        throw new AppException(
          HttpStatus.CONFLICT,
          'NOT_COUNTED',
          'The salon does not count the pieces of this product',
        );
      if (
        staffId &&
        !(await tx.staffMember.findFirst({
          where: { id: staffId, locationId, active: true },
          select: { id: true },
        }))
      )
        throw notFound('Staff member');
      await refuseExpired(tx, id);
      if (stockQuantity < quantity)
        throw new AppException(
          HttpStatus.CONFLICT,
          'OUT_OF_STOCK',
          `Only ${stockQuantity} in stock`,
        );
      const held = (await heldQuantities(tx, [id])).get(id);
      if (stockQuantity - (held ?? 0) < quantity) throw productReserved();
      const after = await tx.product.update({
        where: { id },
        data: { stockQuantity: stockQuantity - quantity },
      });
      const movementId = await movement(
        tx,
        id,
        'internal_use',
        -quantity,
        after.stockQuantity,
        userId,
      );
      const use = await tx.stockInternalUse.create({
        data: {
          locationId,
          productId: id,
          movementId,
          name: after.name,
          quantity,
          unitCostGrosze: after.purchasePriceGrosze,
          currency: after.currency,
          staffId,
          createdByUserId: userId,
        },
        include: withStaff,
      });
      return { use, product: toProduct(after, location.shopLowStockAt, true, held) };
    });
    return { use: (await this.view([use], location.timezone))[0]!, product };
  }

  /** Taken by mistake: the pieces are back on the shelf. Asked twice, they come back once. */
  async cancel(
    m: MembershipContext,
    userId: string,
    locationId: string,
    useId: string,
  ): Promise<InternalUseResult> {
    const location = await this.access.writable(m, locationId, 'manageShop');
    const { use, product } = await this.prisma.$transaction(async (tx) => {
      const found = await tx.stockInternalUse.findFirst({ where: { id: useId, locationId } });
      if (!found) throw notFound('Internal use');
      // The product leaves the list only under this lock, so its history cannot move meanwhile.
      if (!found.productId) throw notFound('Product');
      const { id, stockQuantity } = await lockStock(tx, locationId, found.productId);
      const { count } = await tx.stockInternalUse.updateMany({
        where: { id: useId, cancelledAt: null },
        data: { cancelledAt: new Date(), cancelledByUserId: userId },
      });
      // Nothing to add to when the salon stopped counting the product since.
      if (count === 1 && stockQuantity !== null) {
        const quantityAfter = stockQuantity + found.quantity;
        await tx.product.update({ where: { id }, data: { stockQuantity: quantityAfter } });
        await movement(tx, id, 'internal_use_removed', found.quantity, quantityAfter, userId);
      }
      const held = (await heldQuantities(tx, [id])).get(id);
      return {
        use: await tx.stockInternalUse.findUniqueOrThrow({
          where: { id: useId },
          include: withStaff,
        }),
        product: toProduct(
          await tx.product.findUniqueOrThrow({ where: { id } }),
          location.shopLowStockAt,
          true,
          held,
        ),
      };
    });
    return { use: (await this.view([use], location.timezone))[0]!, product };
  }

  async list(
    m: MembershipContext,
    locationId: string,
    month?: string,
  ): Promise<InternalUsesResponse> {
    const location = await this.access.writable(m, locationId, 'manageShop');
    const shown = month ?? localToday(Date.now(), location.timezone).slice(0, 7);
    const start = new Date(zonedToInstant(`${shown}-01`, 0, location.timezone));
    const end = new Date(zonedToInstant(`${nextMonth(shown)}-01`, 0, location.timezone));
    const currency = (await pricingSettings(this.prisma, locationId))?.currency ?? null;
    const within = { gte: start, lt: end };
    const rows = await this.prisma.stockInternalUse.findMany({
      where: { locationId, OR: [{ createdAt: within }, { cancelledAt: within }] },
      include: withStaff,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const inMonth = (at: Date | null) => at !== null && at >= start && at < end;
    let costGrosze = 0;
    let piecesWithoutCost = 0;
    for (const row of rows) {
      const sign = Number(inMonth(row.createdAt)) - Number(inMonth(row.cancelledAt));
      if (row.unitCostGrosze !== null && row.currency === currency)
        costGrosze += sign * row.quantity * row.unitCostGrosze;
      else if (row.cancelledAt === null) piecesWithoutCost += row.quantity;
    }
    return {
      month: shown,
      currency,
      costGrosze,
      piecesWithoutCost,
      uses: await this.view(rows, location.timezone),
    };
  }

  private async view(rows: Use[], timezone: string): Promise<InternalUseResult['use'][]> {
    const ids = [...new Set(rows.flatMap((r) => r.createdByUserId ?? []))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => {
      const local = instantToLocal(r.createdAt.getTime(), timezone);
      return {
        id: r.id,
        productId: r.productId,
        name: r.name,
        quantity: r.quantity,
        staffId: r.staffId,
        staffName: r.staff?.displayName ?? null,
        costGrosze: r.unitCostGrosze === null ? null : r.quantity * r.unitCostGrosze,
        currency: r.currency,
        at: r.createdAt.toISOString(),
        date: local.date,
        time: local.time,
        byName: (r.createdByUserId && names.get(r.createdByUserId)) || null,
        cancelledAt: r.cancelledAt?.toISOString() ?? null,
      };
    });
  }
}
