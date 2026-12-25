import { z } from 'zod';
import { orderFields } from './shipping.schemas';
import type { Order } from './shipping.service';

/** Task A21: one salon's order in a personal data export. */
export const exportedOrder = z.strictObject({
  salon: z.string(),
  seller: z.string().nullable(),
  status: orderFields.shape.status,
  orderedAt: z.string(),
  pickupAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  street: z.string().nullable(),
  postalCode: z.string().nullable(),
  city: z.string().nullable(),
  carrier: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  items: z.array(
    z.strictObject({ name: z.string(), quantity: z.number().int(), priceGrosze: z.number().int() }),
  ),
  shippingGrosze: z.number().int(),
  totalGrosze: z.number().int(),
  currency: z.string(),
});

export const exportOrder = (o: Order): z.infer<typeof exportedOrder> => ({
  salon: o.location.name,
  seller: o.seller?.name ?? null,
  status: o.status,
  orderedAt: o.createdAt.toISOString(),
  pickupAt: o.pickupAt?.toISOString() ?? null,
  deliveredAt: o.deliveredAt?.toISOString() ?? null,
  cancelledAt: o.cancelledAt?.toISOString() ?? null,
  name: o.name,
  email: o.email,
  phone: o.phone,
  street: o.street,
  postalCode: o.postalCode,
  city: o.city,
  carrier: o.carrier,
  trackingNumber: o.trackingNumber,
  items: o.items.map((i) => ({
    name: i.name,
    quantity: i.quantity,
    priceGrosze: i.unitPriceGrosze,
  })),
  shippingGrosze: o.shippingGrosze,
  totalGrosze: o.totalGrosze,
  currency: o.currency,
});
