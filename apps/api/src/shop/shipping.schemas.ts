import { z } from 'zod';
import { sendCodeSchema } from '../booking/booking.schemas';
import { responseSchema } from '../common/openapi';

export const orderCodeInput = sendCodeSchema.pick({ email: true, locale: true });
export const shippingInput = sendCodeSchema.pick({ name: true, phone: true, locale: true }).extend({
  street: z.string().trim().min(1).max(200),
  postalCode: z.string().regex(/^\d{2}-\d{3}$/),
  city: z.string().trim().min(1).max(100),
  country: z.literal('PL'),
  items: z
    .array(
      z.object({ productId: z.uuid().toLowerCase(), quantity: z.number().int().min(1).max(999) }),
    )
    .min(1)
    .max(50)
    .refine(
      (rows) => new Set(rows.map((r) => r.productId)).size === rows.length,
      'Duplicate product',
    ),
});
export const guestShippingInput = shippingInput.extend({
  email: orderCodeInput.shape.email,
  code: z.string().regex(/^\d{6}$/),
});
export const pickupInput = shippingInput.pick({ items: true, locale: true }).extend({
  pickupAt: z.iso.datetime({ offset: true }),
});
export const guestPickupInput = pickupInput.extend({
  email: orderCodeInput.shape.email,
  code: guestShippingInput.shape.code,
});
export type PickupInput = z.infer<typeof pickupInput>;
export type GuestPickupInput = z.infer<typeof guestPickupInput>;
export const pickupSchedule = responseSchema(
  'PickupSchedule',
  z.strictObject({
    timezone: z.string(),
    days: z.array(
      z.strictObject({
        date: z.string(),
        slots: z.array(z.strictObject({ time: z.string(), pickupAt: z.string() })),
      }),
    ),
  }),
);
export const carriers = ['inpost', 'dpd', 'poczta_polska', 'other'] as const;
export const shippingAction = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('accepted') }),
  z.strictObject({
    status: z.literal('shipped'),
    carrier: z.enum(carriers),
    trackingNumber: z.string().trim().min(1).max(100),
  }),
  z.strictObject({ status: z.literal('delivered') }),
  z.strictObject({ status: z.literal('cancelled') }),
]);
const orderFields = z.strictObject({
  id: z.uuid(),
  locationId: z.uuid(),
  status: z.enum(['new', 'accepted', 'shipped', 'delivered', 'cancelled']),
  createdAt: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  street: z.string().nullable(),
  postalCode: z.string().nullable(),
  city: z.string().nullable(),
  country: z.literal('PL'),
  currency: z.string(),
  paymentMethod: z.enum(['cod', 'at_salon']),
  pickupAt: z.string().optional(),
  pickupTimezone: z.string().optional(),
  salonName: z.string().optional(),
  shippingGrosze: z.number().int(),
  totalGrosze: z.number().int(),
  carrier: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  items: z.array(
    z.strictObject({
      productId: z.uuid().nullable(),
      name: z.string(),
      unitPriceGrosze: z.number().int(),
      quantity: z.number().int(),
    }),
  ),
});
export const shippingOrder = responseSchema('ShippingOrder', orderFields);
export const shippingOrders = responseSchema(
  'ShippingOrders',
  z.strictObject({ orders: z.array(orderFields) }),
);
export const orderCodeSent = responseSchema(
  'ShippingCodeSent',
  z.strictObject({ expiresAt: z.string() }),
);
export type ShippingInput = z.infer<typeof shippingInput>;
export type GuestShippingInput = z.infer<typeof guestShippingInput>;
export type ShippingAction = z.infer<typeof shippingAction>;
export type CodeInput = z.infer<typeof orderCodeInput>;

// Mobile ticket representation, negotiated separately from the shared ShippingOrder DTO.
export const ticketMedia = 'application/vnd.beauty.ticket+json';
export const pickupEdit = z.union([
  pickupInput.pick({ pickupAt: true }).strict(),
  z.strictObject({ status: z.literal('cancelled') }),
]);
export type PickupEdit = z.infer<typeof pickupEdit>;
