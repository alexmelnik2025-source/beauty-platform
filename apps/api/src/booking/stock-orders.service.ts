import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException, notFound } from '../common/app-exception';
import type { MembershipContext } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import type { SaveStockOrderInput, StockOrdersResponse } from './stock-orders.schemas';

const changed = () =>
  new AppException(
    HttpStatus.CONFLICT,
    'STOCK_ORDER_CHANGED',
    'Somebody changed this order meanwhile',
  );

/** The order cannot change while this transaction runs. */
async function lockOrder(tx: Prisma.TransactionClient, locationId: string, orderId: string) {
  await tx.$queryRaw`SELECT id FROM stock_order WHERE id = ${orderId}::uuid AND location_id = ${locationId}::uuid FOR UPDATE`;
  const order = await tx.stockOrder.findFirst({
    where: { id: orderId, locationId },
    include: { lines: true },
  });
  if (!order) throw notFound('Stock order');
  return order;
}

/**
 * N75: the pieces that came are taken off what is on the way. What is missing stays on the way
 * until it comes, or until a person says it will not.
 */
export async function receiveOrder(
  tx: Prisma.TransactionClient,
  locationId: string,
  orderId: string,
  items: readonly { productId: string; quantity: number }[],
) {
  const order = await lockOrder(tx, locationId, orderId);
  if (order.status !== 'sent') throw changed();
  const came = new Map(items.map((item) => [item.productId.toLowerCase(), item.quantity]));
  let missing = false;
  for (const line of order.lines) {
    const quantity = (line.productId && came.get(line.productId)) || 0;
    if (quantity)
      await tx.stockOrderLine.update({
        where: { id: line.id },
        data: { receivedQuantity: { increment: quantity } },
      });
    if (line.productId && line.receivedQuantity + quantity < line.quantity) missing = true;
  }
  await tx.stockOrder.update({
    where: { id: orderId },
    data: {
      version: { increment: 1 },
      ...(missing ? {} : { status: 'received', closedAt: new Date() }),
    },
  });
}

/**
 * N75 "Zamówienie": a draft for each supplier, kept for everybody who manages the shop. Nothing is
 * bought and nothing is sent from here: a person sends it and says so. Then its pieces are on the
 * way, and deliveries take them off.
 */
@Injectable()
export class StockOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
  ) {}

  async list(m: MembershipContext, locationId: string): Promise<StockOrdersResponse> {
    await this.access.writable(m, locationId, 'manageShop');
    const [orders, packs, terms] = await Promise.all([
      this.prisma.stockOrder.findMany({
        where: { locationId, status: { in: ['draft', 'sent'] } },
        include: { lines: { orderBy: [{ name: 'asc' }, { id: 'asc' }] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.product.findMany({
        where: { locationId, status: 'active', packSize: { not: null } },
        select: { id: true, packSize: true },
        orderBy: { id: 'asc' },
      }),
      this.prisma.$queryRaw<{ supplier: string | null; leadDays: number; reserveWeeks: number }[]>`
        SELECT DISTINCT ON (lower(coalesce(supplier, '')))
          supplier, lead_days AS "leadDays", reserve_weeks AS "reserveWeeks"
        FROM stock_order WHERE location_id = ${locationId}::uuid
        ORDER BY lower(coalesce(supplier, '')), updated_at DESC, id DESC`,
    ]);
    return {
      orders: orders.map((order) => ({
        id: order.id,
        supplier: order.supplier,
        status: order.status as 'draft' | 'sent',
        version: order.version,
        leadDays: order.leadDays,
        reserveWeeks: order.reserveWeeks,
        updatedAt: order.updatedAt.toISOString(),
        sentAt: order.sentAt?.toISOString() ?? null,
        items: order.lines.map((line) => ({
          productId: line.productId,
          name: line.name,
          quantity: line.quantity,
          received: line.receivedQuantity,
        })),
      })),
      packs: packs.map(({ id, packSize }) => ({ productId: id, packSize: packSize! })),
      terms,
    };
  }

  /** The draft as it is on the screen. The same one saved again changes nothing. */
  async save(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: SaveStockOrderInput,
  ): Promise<StockOrdersResponse> {
    await this.access.writable(m, locationId, 'manageShop');
    const { supplier, leadDays, reserveWeeks } = input;
    const items = input.items.map((item) => ({ ...item, productId: item.productId.toLowerCase() }));
    const ids = [
      ...new Set([...items, ...(input.packs ?? [])].map((x) => x.productId.toLowerCase())),
    ];
    try {
      await this.prisma.$transaction(async (tx) => {
        const [found] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM stock_order
          WHERE location_id = ${locationId}::uuid AND status = 'draft'
            AND lower(coalesce(supplier, '')) = lower(${supplier ?? ''})`;
        const draft = found ? await lockOrder(tx, locationId, found.id) : null;
        const products = await tx.product.findMany({
          where: { id: { in: ids }, locationId, status: 'active' },
          select: { id: true, name: true },
        });
        if (products.length !== ids.length) throw notFound('Product');
        const names = new Map(products.map((p) => [p.id, p.name]));
        if (draft && draft.version !== input.version) {
          // The answer got lost and the same draft comes again.
          const same =
            draft.status === 'draft' &&
            draft.leadDays === leadDays &&
            draft.reserveWeeks === reserveWeeks &&
            draft.lines.length === items.length &&
            items.every((item) =>
              draft.lines.some(
                (line) => line.productId === item.productId && line.quantity === item.quantity,
              ),
            );
          if (!same) throw changed();
        } else {
          // Sent or removed by somebody else since it was opened.
          if ((!draft && input.version !== null) || (draft && draft.status !== 'draft'))
            throw changed();
          const { id } = draft
            ? await tx.stockOrder.update({
                where: { id: draft.id },
                data: { supplier, leadDays, reserveWeeks, version: { increment: 1 } },
              })
            : await tx.stockOrder.create({
                data: { locationId, supplier, leadDays, reserveWeeks, createdByUserId: userId },
              });
          await tx.stockOrderLine.deleteMany({ where: { orderId: id } });
          await tx.stockOrderLine.createMany({
            data: items.map((item) => ({
              orderId: id,
              productId: item.productId,
              name: names.get(item.productId)!,
              quantity: item.quantity,
            })),
          });
        }
        for (const pack of [...(input.packs ?? [])].sort((a, b) =>
          a.productId.localeCompare(b.productId),
        ))
          await tx.product.update({
            where: { id: pack.productId },
            data: { packSize: pack.packSize },
          });
      });
    } catch (cause) {
      // Two people saved the first draft at the same moment: one of them is asked to look.
      if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002')
        throw changed();
      throw cause;
    }
    return this.list(m, locationId);
  }

  /** A person sent it: its pieces are on the way from now on. */
  async sent(
    m: MembershipContext,
    userId: string,
    locationId: string,
    orderId: string,
    version: number,
  ): Promise<StockOrdersResponse> {
    await this.access.writable(m, locationId, 'manageShop');
    await this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, locationId, orderId);
      if (order.status === 'sent') return;
      if (order.status !== 'draft' || order.version !== version) throw changed();
      if (!order.lines.some((line) => line.productId && line.quantity > 0))
        throw new AppException(HttpStatus.CONFLICT, 'STOCK_ORDER_EMPTY', 'Nothing is ordered');
      await tx.stockOrderLine.deleteMany({ where: { orderId, quantity: 0 } });
      await tx.stockOrder.update({
        where: { id: orderId },
        data: {
          status: 'sent',
          sentAt: new Date(),
          sentByUserId: userId,
          version: { increment: 1 },
        },
      });
    });
    return this.list(m, locationId);
  }

  /** A draft nobody needs, or the rest of an order that will not come. It stays in the database. */
  async close(
    m: MembershipContext,
    locationId: string,
    orderId: string,
  ): Promise<StockOrdersResponse> {
    await this.access.writable(m, locationId, 'manageShop');
    await this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, locationId, orderId);
      if (order.status === 'draft' || order.status === 'sent')
        await tx.stockOrder.update({
          where: { id: orderId },
          data: { status: 'closed', closedAt: new Date(), version: { increment: 1 } },
        });
    });
    return this.list(m, locationId);
  }
}
