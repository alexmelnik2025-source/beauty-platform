import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AppException, notFound } from '../common/app-exception';
import { movement } from '../booking/sale-stock';
import type { MembershipContext } from '../common/request-context';
import type { Prisma } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { resizePhoto } from '../scheduling/photos.service';
import { addDays, localToday } from '../scheduling/time';
import { alertAboutOrder } from '../staff-alerts/order-alerts';
import { queueReturnMail } from './order-returns-mail';
import type { ReturnAction, SubmitReturn } from './order-returns.schemas';
import { orderSubject } from './order-texts';
import { queueOrderMail, queueSalonMail } from './shipping-mail';
import { orderNumber } from './order-link';
import { lockProducts, ShippingService } from './shipping.service';

type Tx = Prisma.TransactionClient;
type Scope = Prisma.ShopOrderWhereInput & { id: string; pickupAt: null };
type Buyer = { personId: string; email: string };
// A guest can sign in by email code and use the exact order id from checkout.
// A public tracking link alone never grants access to returns.
export const buyerOrder = (id: string, { personId, email }: Buyer): Scope => ({
  id,
  pickupAt: null,
  email: { not: '' },
  OR: [{ personId }, { personId: null, email }],
});
const claimRows = {
  items: { orderBy: { orderItemId: 'asc' } },
  photos: { select: { slot: true }, orderBy: { slot: 'asc' } },
} satisfies Prisma.ShopReturnInclude;
const rows = {
  location: {
    select: {
      id: true,
      name: true,
      email: true,
      timezone: true,
      organizationId: true,
      defaultLocale: true,
    },
  },
  items: { include: { sale: { select: { stockTaken: true } } }, orderBy: { productId: 'asc' } },
  returns: { include: claimRows, orderBy: { submittedAt: 'desc' } },
} satisfies Prisma.ShopOrderInclude;
type Order = Prisma.ShopOrderGetPayload<{ include: typeof rows }>;
type Claim = Order['returns'][number];

const conflict = (message: string) => new AppException(409, 'INVALID_RETURN', message);
function view(c: Claim) {
  return {
    id: c.id,
    orderId: c.orderId,
    status: c.status,
    kind: c.kind,
    description: c.description,
    submittedAt: c.submittedAt.toISOString(),
    acceptedAt: c.acceptedAt?.toISOString() ?? null,
    receivedAt: c.receivedAt?.toISOString() ?? null,
    rejectedAt: c.rejectedAt?.toISOString() ?? null,
    rejectionReason: c.rejectionReason,
    refundGrosze: c.refundGrosze,
    refundDate: c.refundDate?.toISOString().slice(0, 10) ?? null,
    photoSlots: c.photos.map((p) => p.slot),
    items: c.items.map(({ orderItemId, quantity, resellable }) => ({
      orderItemId,
      quantity,
      resellable,
    })),
  };
}

function details(order: Order) {
  const {
    id: orderId,
    status,
    currency,
    shippingGrosze,
    location: { timezone },
  } = order;
  const withdrawalThrough = order.deliveredAt
    ? addDays(localToday(order.deliveredAt.getTime(), timezone), 14)
    : null;
  const used = new Map<string, number>();
  for (const claim of order.returns) {
    if (claim.status === 'rejected') continue;
    for (const i of claim.items)
      used.set(i.orderItemId, (used.get(i.orderItemId) ?? 0) + i.quantity);
  }
  const items = order.items.map(({ id, name, unitPriceGrosze, quantity }) => ({
    orderItemId: id,
    name,
    unitPriceGrosze,
    quantity,
    remaining: quantity - (used.get(id) ?? 0),
  }));
  const canComplain =
    (status === 'shipped' || status === 'delivered') && items.some((i) => i.remaining > 0);
  return {
    orderId,
    status,
    currency,
    shippingGrosze,
    timezone,
    withdrawalThrough,
    canCancel: status === 'new' || status === 'accepted',
    canComplain,
    canWithdraw:
      canComplain &&
      (status === 'shipped' ||
        (withdrawalThrough !== null && localToday(Date.now(), timezone) <= withdrawalThrough)),
    items,
    returns: order.returns.map(view),
  };
}

// Same lock as shipment and delivery. Re-read ownership, status, quantities and
// earlier refunds after waiting, including when a customer was erased meanwhile.
async function locked(tx: Tx, where: Scope) {
  const found = await tx.shopOrder.findFirst({ where, select: { id: true } });
  if (!found) throw notFound('Order');
  await tx.$queryRaw`SELECT id FROM shop_order WHERE id=${found.id}::uuid FOR UPDATE`;
  const order = await tx.shopOrder.findFirst({ where, include: rows });
  if (!order) throw notFound('Order');
  return order;
}

function quantities(items: { orderItemId: string; quantity: number }[]) {
  return new Map(items.map((i) => [i.orderItemId, i.quantity]));
}
function sameItems(
  items: { orderItemId: string; quantity: number }[],
  expected: Map<string, number>,
) {
  return (
    items.length === expected.size && items.every((i) => i.quantity === expected.get(i.orderItemId))
  );
}

function sameDecision(claim: Claim, action: ReturnAction) {
  switch (action.status) {
    case 'accepted':
      return true;
    case 'rejected':
      return claim.rejectionReason === action.rejectionReason;
    case 'refunded':
      return (
        claim.refundGrosze === action.refundGrosze &&
        claim.refundDate?.toISOString().slice(0, 10) === action.refundDate
      );
    case 'received': {
      const inspected = new Map<string, number>();
      for (const line of claim.items)
        if (line.resellable) inspected.set(line.orderItemId, line.resellable);
      return sameItems(action.resellable, inspected);
    }
  }
}

async function receive(
  tx: Tx,
  order: Order,
  claim: Claim,
  action: Extract<ReturnAction, { status: 'received' }>,
  userId: string,
) {
  const good = quantities(action.resellable);
  const returned = quantities(claim.items);
  for (const [id, count] of good) {
    if (count > (returned.get(id) ?? 0)) throw conflict('Invalid resellable quantity');
  }
  const undelivered = order.status === 'shipped';
  if (undelivered) {
    // Refused at the door: no COD payment or sale. A hold covers the entire parcel.
    if (!sameItems(details(order).items, returned))
      throw conflict('Partial receipt requires delivery');
    await tx.shopOrder.update({
      where: { id: order.id },
      data: { status: 'cancelled', cancelledAt: new Date() },
    });
  } else if (order.status !== 'delivered') throw conflict('Order not delivered');

  const items = order.items.filter((i) => returned.has(i.id));
  await lockProducts(
    tx,
    order.locationId,
    items.flatMap((i) => i.productId ?? []),
  );
  for (const item of items) {
    const resellable = good.get(item.id) ?? 0;
    await tx.shopReturnItem.update({
      where: { returnId_orderItemId: { returnId: claim.id, orderItemId: item.id } },
      data: { resellable },
    });
    // For a refused parcel cancelling already releases the hold. Write off only
    // damaged pieces. A delivered parcel can only reverse an actual deduction.
    const change = undelivered ? resellable - item.quantity : resellable;
    if (!change || !item.productId || (!undelivered && !item.sale?.stockTaken)) continue;
    const where = { id: item.productId, locationId: order.locationId };
    const product = await tx.product.findFirst({ where, select: { stockQuantity: true } });
    if (product?.stockQuantity == null) continue;
    const quantityAfter = product.stockQuantity + change;
    if (quantityAfter < 0) throw conflict('Insufficient stock');
    await tx.product.update({ where, data: { stockQuantity: quantityAfter } });
    await movement(
      tx,
      item.productId,
      undelivered ? 'write_off' : 'sale_removed',
      change,
      quantityAfter,
      userId,
    );
  }
}

function refund(
  order: Order,
  claim: Claim,
  action: Extract<ReturnAction, { status: 'refunded' }>,
  userId: string,
) {
  if (order.status !== 'delivered' || !order.deliveredAt) throw conflict('No payment on delivery');
  const { timezone } = order.location;
  if (
    action.refundDate < localToday(order.deliveredAt.getTime(), timezone) ||
    action.refundDate > localToday(Date.now(), timezone)
  )
    throw conflict('Invalid refund date');
  const prices = new Map(order.items.map((i) => [i.id, i.unitPriceGrosze]));
  const subtotal = (c: Claim) =>
    c.items.reduce((sum, i) => sum + i.quantity * prices.get(i.orderItemId)!, 0);
  // A partial return cannot refund other lines or pay the shipping fee twice.
  const shippingUsed = order.returns.reduce(
    (sum, c) => sum + Math.max(0, (c.refundGrosze ?? 0) - subtotal(c)),
    0,
  );
  const paid = order.returns.reduce((sum, c) => sum + (c.refundGrosze ?? 0), 0);
  if (
    action.refundGrosze > subtotal(claim) + order.shippingGrosze - shippingUsed ||
    paid + action.refundGrosze > order.totalGrosze
  )
    throw conflict('Refund exceeds order amount');
  return {
    refundDate: new Date(action.refundDate),
    refundGrosze: action.refundGrosze,
    refundedById: userId,
  };
}

@Injectable()
export class OrderReturnsService {
  constructor(
    private readonly db: PrismaService,
    private readonly access: LocationAccessService,
    private readonly shipping: ShippingService,
  ) {}
  async mine(where: Scope) {
    const order = await this.db.shopOrder.findFirst({ where, include: rows });
    if (!order) throw notFound('Order');
    return details(order);
  }
  async list(m: MembershipContext, locationId: string) {
    await this.access.readable(m, locationId);
    const orders = await this.db.shopOrder.findMany({
      where: { locationId, pickupAt: null, returns: { some: {} } },
      include: rows,
      orderBy: { createdAt: 'desc' },
    });
    return { orders: orders.map(details) };
  }
  cancel(where: Scope) {
    return this.db.$transaction(async (tx) => {
      const order = await locked(tx, where);
      if (order.status === 'cancelled') return details(order);
      if (!details(order).canCancel)
        throw new AppException(409, 'INVALID_ORDER_STATUS', 'Already shipped');
      const updated = await tx.shopOrder.update({
        where: { id: order.id },
        data: { status: 'cancelled', cancelledAt: new Date() },
      });
      await queueOrderMail(tx, updated, order.location, this.shipping.url(order.id));
      await queueSalonMail(
        tx,
        order.id,
        order.location,
        orderSubject(order.location.defaultLocale, order.location.timezone, 'cancelled'),
      );
      await alertAboutOrder(
        tx,
        'shop.order_cancelled',
        { ...updated, number: orderNumber(order.id) },
        order.location,
      );
      return details({ ...order, ...updated });
    });
  }
  submit(where: Scope, body: SubmitReturn) {
    return this.db.$transaction(async (tx) => {
      const order = await locked(tx, where);
      const { kind, requestId, items } = body;
      const description = body.kind === 'withdrawal' ? null : body.description;
      const previous = order.returns.find((c) => c.requestId === requestId);
      if (previous) {
        if (
          previous.kind !== kind ||
          previous.description !== description ||
          !sameItems(previous.items, quantities(items))
        )
          throw new AppException(422, 'IDEMPOTENCY_KEY_REUSED', 'Request id already used');
        return view(previous);
      }
      const state = details(order);
      if (!state.canComplain) throw conflict('No returnable items');
      if (kind === 'withdrawal' && !state.canWithdraw)
        throw new AppException(409, 'WITHDRAWAL_EXPIRED', 'Withdrawal period ended');
      for (const line of items) {
        const item = state.items.find((i) => i.orderItemId === line.orderItemId);
        if (!item || line.quantity > item.remaining) throw conflict('Invalid return quantity');
      }
      const claim = await tx.shopReturn.create({
        data: { orderId: order.id, requestId, kind, description, items: { create: items } },
        include: claimRows,
      });
      await queueReturnMail(tx, order, claim);
      return view(claim);
    });
  }
  async change(
    m: MembershipContext,
    userId: string,
    locationId: string,
    id: string,
    returnId: string,
    action: ReturnAction,
  ) {
    await this.access.writable(m, locationId, 'manageShop');
    return this.db.$transaction(async (tx) => {
      const order = await locked(tx, { id, locationId, pickupAt: null });
      const claim = order.returns.find((c) => c.id === returnId.toLowerCase());
      if (!claim) throw notFound('Return');
      const { status } = action;
      if (claim.status === status) {
        if (!sameDecision(claim, action)) throw conflict('Decision already recorded');
        return view(claim);
      }
      const previous = {
        accepted: ['submitted'],
        rejected: ['submitted', 'accepted'],
        received: ['accepted'],
        refunded: ['received'],
      };
      if (!previous[status].includes(claim.status)) throw conflict('Invalid return transition');
      let data: Prisma.ShopReturnUpdateInput = { status };
      switch (action.status) {
        case 'accepted':
          data.acceptedAt = new Date();
          break;
        case 'rejected':
          data.rejectedAt = new Date();
          data.rejectionReason = action.rejectionReason;
          break;
        case 'received':
          await receive(tx, order, claim, action, userId);
          data.receivedAt = new Date();
          break;
        case 'refunded':
          data = { status, ...refund(order, claim, action, userId) };
          break;
      }
      const updated = await tx.shopReturn.update({
        where: { id: claim.id },
        data,
        include: claimRows,
      });
      await queueReturnMail(tx, order, updated);
      return view(updated);
    });
  }
  async upload(where: Scope, returnId: string, slot: number, req: Request) {
    const allowed = { ...where, returns: { some: { id: returnId } } };
    if (!(await this.db.shopOrder.findFirst({ where: allowed, select: { id: true } })))
      throw notFound('Return');
    const { contentType, data } = await resizePhoto(req, 1600);
    return this.db.$transaction(async (tx) => {
      const order = await locked(tx, allowed);
      const claim = order.returns.find((c) => c.id === returnId.toLowerCase())!;
      if (claim.kind === 'withdrawal' || claim.status !== 'submitted')
        throw conflict('Photos not allowed');
      const saved = await tx.shopReturnPhoto.findUnique({
        where: { returnId_slot: { returnId, slot } },
      });
      if (saved) {
        if (!Buffer.from(saved.data).equals(data)) throw conflict('Photo slot already used');
        return;
      }
      await tx.shopReturnPhoto.create({ data: { returnId, slot, contentType, data } });
    });
  }
  async photo(where: Scope, returnId: string, slot: number) {
    const photo = await this.db.shopReturnPhoto.findFirst({
      where: { returnId, slot, claim: { order: where } },
    });
    if (!photo) throw notFound('Photo');
    return photo;
  }
  async salonPhoto(
    m: MembershipContext,
    locationId: string,
    id: string,
    returnId: string,
    slot: number,
  ) {
    await this.access.readable(m, locationId);
    return this.photo({ locationId, id, pickupAt: null }, returnId, slot);
  }
}
