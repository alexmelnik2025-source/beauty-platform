import { keepAccount } from '../client/client-session';
import { lockPublication } from '../common/platform-access';
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppException, notFound } from '../common/app-exception';
import { sameText } from '../common/same-text';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { changed, current, lock, settleBasket, touch } from './market-basket';
import type {
  BasketOrderInput,
  ClientOrderResponse,
  PlacedMarketOrderResponse,
} from './market-basket.schemas';
import { markHeld } from './put-aside';
import { orderNumber } from './order-link';
import { queueClientOrderMail } from './shipping-mail';
import { orderRows, owned, ShippingService, ticket, type Order } from './shipping.service';

type Tx = Prisma.TransactionClient;
type Client = { personId: string; email: string };

/**
 * Locks what the order depends on, always in this order: the basket (by the caller), the products
 * by id, their LOTs by id. Another order for the same last piece waits here and then counts ours.
 */
async function lockOffers(tx: Tx, marketOfferIds: string[]) {
  const products = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM product
    WHERE market_offer_id = ANY(${marketOfferIds}::uuid[]) ORDER BY id FOR UPDATE`;
  const ids = products.map((p) => p.id);
  await tx.$queryRaw`SELECT l.id FROM stock_balance b JOIN lot l ON l.id = b.lot_id
    WHERE b.product_id = ANY(${ids}::uuid[]) ORDER BY l.id FOR SHARE OF l`;
}

function groupBy<T>(rows: T[], keyOf: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

/** Salon orders of one client, gathered into what was ordered at once. */
function clientOrders(rows: Order[]): ClientOrderResponse[] {
  // A row of an older server may not have its client order yet; it has the same id then.
  const groups = groupBy(rows, (row) => row.clientOrderId ?? row.id);
  return [...groups].map(([id, group]) => {
    const parts = group
      .map((row) => ({ ...ticket(row), seller: row.seller?.name ?? null }))
      .sort((a, b) => a.salonName.localeCompare(b.salonName) || a.id.localeCompare(b.id));
    const { createdAt, currency } = parts[0]!;
    const totalOf = (rows: typeof parts) => rows.reduce((sum, p) => sum + p.totalGrosze, 0);
    // A part is paid when it is handed over or delivered (A22).
    const unpaid = parts.filter((p) => p.status !== 'delivered' && p.status !== 'cancelled');
    return {
      id,
      createdAt,
      currency,
      totalGrosze: totalOf(parts),
      toPayGrosze: totalOf(unpaid),
      parts,
    };
  });
}

/**
 * Task A21: one order of the client made from the confirmed Market basket. Each seller at each
 * salon gets its own part: an ordinary ShopOrder, so the salon's screens, statuses, pickup, sales
 * and reports need nothing new, and nothing there leads to the other parts.
 */
@Injectable()
export class MarketOrdersService {
  constructor(
    private readonly db: PrismaService,
    private readonly shipping: ShippingService,
  ) {}

  async mine({ personId, email }: Client) {
    const rows = await this.db.shopOrder.findMany({
      where: owned(personId, email),
      include: orderRows,
      orderBy: { createdAt: 'desc' },
    });
    return { orders: clientOrders(rows) };
  }

  place(
    { personId, email }: Client,
    idempotencyKey: string,
    { version, locale }: BasketOrderInput,
  ): Promise<PlacedMarketOrderResponse> {
    return settleBasket(this.db, async (tx) => {
      const reply = async (id: string) => {
        const rows = await tx.shopOrder.findMany({
          where: { clientOrderId: id, personId },
          include: orderRows,
        });
        const [order] = clientOrders(rows);
        if (!order) throw notFound('Order');
        return { order, basket: (await current(tx, personId))!.basket };
      };
      await keepAccount(tx, email);
      const { items: wanted } = await lock(tx, personId);
      const key = { personId, idempotencyKey };
      const done = await tx.clientOrder.findUnique({ where: { personId_idempotencyKey: key } });
      if (done) {
        if (done.basketVersion !== version)
          throw new AppException(
            422,
            'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was used for a different basket',
          );
        return reply(done.id);
      }
      await lockPublication(
        tx,
        wanted.map((item) => item.locationId),
      );
      await lockOffers(
        tx,
        wanted.map((i) => i.marketOfferId),
      );
      // Prices, stock, permission, country and pickup times as they are under the locks. Any
      // difference from what the client agreed to has started another version.
      const { basket, market, lines } = (await current(tx, personId))!;
      const refuse = (conflict: { code: string; message: string }) => ({
        order: undefined as never,
        basket,
        conflict,
      });
      if (basket.calculation?.version !== version || !market) return refuse(changed);
      if (!basket.calculation.confirmed)
        return refuse({ code: 'BASKET_NOT_CONFIRMED', message: 'Confirm the basket first' });

      const { id: clientOrderId } = await tx.clientOrder.create({
        data: { ...key, basketVersion: version },
      });
      const parts = [];
      const groups = groupBy(
        lines,
        ({ offer }) => offer.locationId + ' ' + offer.sellerOffer!.sellerId,
      );
      for (const group of groups.values()) {
        const { offer, pickupAt } = group[0]!;
        const { location } = offer;
        const { sellerId } = offer.sellerOffer!;
        const items = group.map(({ item, offer }) => ({
          id: randomUUID(),
          productId: offer.id,
          sellerId,
          name: offer.name,
          quantity: item.quantity,
          unitPriceGrosze: offer.priceGrosze,
          currency: market.currency,
        }));
        const { id } = await this.shipping.insert(tx, location, {
          id: randomUUID(),
          clientOrderId,
          sellerId,
          source: 'market',
          personId,
          email,
          pickupAt,
          locale,
          country: market.countryCode,
          destinationCountry: location.country,
          currency: market.currency,
          shippingGrosze: 0,
          totalGrosze: items.reduce((sum, i) => sum + i.quantity * i.unitPriceGrosze, 0),
          items: { createMany: { data: items } },
        });
        // Planned under the locks above.
        await tx.lotAllocation.createMany({
          data: group.flatMap(({ lots }, index) =>
            (lots?.parts ?? []).map((part) => ({ ...part, orderItemId: items[index]!.id })),
          ),
        });
        parts.push({ id, salon: location, statusUrl: this.shipping.url(id) });
      }
      await markHeld(
        tx,
        lines.map(({ offer }) => offer.id),
      );
      await queueClientOrderMail(tx, { email, locale }, parts);

      // What could not be ordered stays, with the pickup time of its salon.
      await tx.marketBasketItem.deleteMany({
        where: { personId, marketOfferId: { in: lines.map((l) => l.item.marketOfferId) } },
      });
      const left = await tx.marketBasketItem.findMany({ where: { personId } });
      await tx.marketBasketPickup.deleteMany({
        where: { personId, locationId: { notIn: left.map((i) => i.locationId) } },
      });
      await touch(tx, personId);
      return reply(clientOrderId);
    });
  }
}

/** Orders of this e-mail in the salons of one company. */
const companyOrders = (email: string, organizationId: string): Prisma.ShopOrderWhereInput => ({
  email: sameText(email),
  location: { organizationId },
});

/** For a data request to one company: only its own parts, never the rest of an order. */
export function companyOrderRows(db: Tx, email: string, organizationId: string) {
  return db.shopOrder.findMany({
    where: companyOrders(email, organizationId),
    include: orderRows,
    orderBy: { createdAt: 'asc' },
  });
}

/**
 * A company erases its client: the contact leaves its own parts, which stay for its sales and
 * reports. Parts at other companies are theirs to erase. An open part can still be handed over: it
 * is called by its number, like any order without a name, and its client gets no more e-mails.
 * Returns the ids of the parts.
 */
export async function forgetOrders(tx: Tx, email: string, organizationId: string) {
  const rows = await tx.shopOrder.findMany({
    where: companyOrders(email, organizationId),
    select: { id: true, clientOrderId: true },
    orderBy: { id: 'asc' },
  });
  for (const { id } of rows)
    await tx.shopOrder.update({
      where: { id },
      data: {
        name: orderNumber(id),
        email: '',
        personId: null,
        phone: null,
        street: null,
        postalCode: null,
        city: null,
      },
    });
  const claims = { orderId: { in: rows.map((o) => o.id) } };
  await tx.shopReturnPhoto.deleteMany({ where: { claim: claims } });
  await tx.shopReturn.updateMany({
    where: claims,
    data: { description: null, rejectionReason: null },
  });
  const clientOrderIds = rows.flatMap((o) => o.clientOrderId ?? []);
  await tx.shopOrderMail.deleteMany({
    where: {
      recipient: sameText(email),
      OR: [
        { orderId: { in: rows.map((o) => o.id) } },
        // The confirmation is queued on just one part, but links to every part.
        // Match two status links (SQL LIKE) to keep single-part updates from other salons.
        {
          order: { clientOrderId: { in: clientOrderIds } },
          text: { contains: '/public/shop/orders/%/public/shop/orders/' },
        },
      ],
    },
  });
  // A code asked for and never used.
  await tx.shopOrderCode.deleteMany({
    where: { email: sameText(email), location: { organizationId } },
  });
  // The order itself forgets the client with the last part that knew them.
  await tx.clientOrder.updateMany({
    where: {
      id: { in: clientOrderIds },
      parts: { none: { personId: { not: null } } },
    },
    data: { personId: null, idempotencyKey: null },
  });
  return rows.map((o) => o.id);
}
