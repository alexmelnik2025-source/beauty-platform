import type { Prisma } from '../generated/prisma/client';

/**
 * Shop orders handed over or delivered in a period. They have no visit, and their sales credit no
 * specialist, so in every report they are products of the salon. Couriers also collect the
 * delivery fee: it is received money, but not a product. Sales tax (USA) of the orders collected at
 * the salon is `taxGrosze`, in no other sum.
 */
export async function deliveredOrders(
  db: Prisma.TransactionClient,
  locationId: string,
  period: { gte: Date; lt: Date },
) {
  const orders = await db.shopOrder.findMany({
    where: { locationId, status: 'delivered', deliveredAt: period },
    select: {
      id: true,
      pickupAt: true,
      pickupPaymentMethod: true,
      totalGrosze: true,
      productTaxGrosze: true,
      deliveredAt: true,
      items: {
        select: {
          id: true,
          name: true,
          quantity: true,
          unitPriceGrosze: true,
          sale: { select: { unitCostGrosze: true } },
        },
      },
    },
  });
  const sum = { pickupsGrosze: 0, courierGrosze: 0, productsGrosze: 0, taxGrosze: 0 };
  for (const order of orders) {
    if (order.pickupAt) sum.pickupsGrosze += order.totalGrosze;
    else sum.courierGrosze += order.totalGrosze;
    sum.taxGrosze += order.productTaxGrosze;
    for (const item of order.items) sum.productsGrosze += item.quantity * item.unitPriceGrosze;
  }
  return {
    ...sum,
    orders: orders.map((order) => ({
      ...order,
      paymentMethod: order.pickupAt ? (order.pickupPaymentMethod ?? 'other') : ('other' as const),
    })),
  };
}
