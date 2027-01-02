import { z } from 'zod';
import { productTaxSchema } from '../reports/sales-tax';
import { paymentMethodSchema } from '../common/enums.schemas';
import { sendCodeSchema } from '../booking/booking.schemas';
import { responseSchema } from '../common/openapi';

export const orderCodeInput = sendCodeSchema.pick({ email: true, locale: true });
const country = z.string().regex(/^[A-Z]{2}$/);
const currency = z.string().regex(/^[A-Z]{3}$/);
const orderLine = z.strictObject({
  productId: z.uuid().toLowerCase().describe('Salon product ID or the published Market offer ID'),
  quantity: z.number().int().min(1).max(999),
  currency: currency.optional(),
});
const shippingLine = orderLine.extend({
  expectedPriceGrosze: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      'Unit price shown at checkout. A change returns 409 PRICE_CHANGED with oldPriceGrosze and newPriceGrosze in error.details.',
    ),
});
function orderLines<T extends typeof orderLine | typeof pickupLine | typeof shippingLine>(line: T) {
  return z
    .array(line)
    .min(1)
    .max(50)
    .refine(
      (rows) => new Set(rows.map((r) => r.productId)).size === rows.length,
      'Duplicate product',
    );
}
const pickupLine = orderLine.extend({
  recommendationId: z.uuid().optional(),
  expectedPriceGrosze: z.number().int().nonnegative().optional(),
});

// Existing clients can omit these expectations. When supplied they must match checkout.
const orderInput = z.strictObject({
  locale: sendCodeSchema.shape.locale,
  country: country.optional(),
  originCountry: country.optional(),
  destinationCountry: country.optional(),
  currency: currency.optional(),
  shippingCurrency: currency.optional(),
  items: orderLines(orderLine),
});
export const shippingInput = orderInput.extend({
  items: orderLines(shippingLine),
  expectedShippingGrosze: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      'Delivery fee shown after free shipping. A change returns 409 PRICE_CHANGED with oldPriceGrosze and newPriceGrosze in error.details.',
    ),
  name: sendCodeSchema.shape.name,
  phone: sendCodeSchema.shape.phone,
  street: z.string().trim().min(1).max(200),
  postalCode: z.string().trim().min(3).max(12),
  city: z.string().trim().min(1).max(100),
  country,
});
export const guestShippingInput = shippingInput.extend({
  email: orderCodeInput.shape.email,
  code: z.string().regex(/^\d{6}$/),
});
const pickup = orderInput.extend({
  pickupAt: z.iso.datetime({ offset: true }),
});
export const pickupInput = pickup.extend({ items: orderLines(pickupLine) });
export const guestPickupInput = pickup.extend({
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
  z.strictObject({
    status: z.literal('delivered'),
    totalGrosze: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        'Of an order collected at the salon: what the screen said the client pays, with the sales tax in the USA. Another sum on the server → 409 PRICE_CHANGED, left out while there is tax → 409 SALES_TAX_ADDED, and nothing is handed over',
      ),
    pickupPaymentMethod: paymentMethodSchema
      .optional()
      .describe('Tender collected at salon pickup only. Older apps omit it.'),
  }),
  z.strictObject({ status: z.literal('cancelled') }),
]);
export const orderFields = z.strictObject({
  id: z.uuid(),
  locationId: z.uuid(),
  status: z.enum(['new', 'accepted', 'shipped', 'delivered', 'cancelled']),
  createdAt: z.string(),
  // Replayed idempotent responses can lack the two times and the pictures.
  deliveredAt: z.string().nullish(),
  cancelledAt: z
    .string()
    .nullish()
    .describe('null also for an order cancelled before this time was kept'),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  street: z.string().nullable(),
  postalCode: z.string().nullable(),
  city: z.string().nullable(),
  country: z.string(),
  // Idempotent retries can replay a response cached before snapshots were added.
  originCountry: z.string().nullish(),
  destinationCountry: z.string().optional(),
  shippingCurrency: z.string().optional(),
  currency: z.string(),
  paymentMethod: z.enum(['cod', 'at_salon']),
  pickupPaymentMethod: paymentMethodSchema.optional(),
  pickupAt: z.string().optional(),
  pickupTimezone: z.string().optional(),
  salonName: z.string().optional(),
  salonAddress: z.string().optional().describe('Where to collect; only by the order link'),
  shippingGrosze: z.number().int(),
  totalGrosze: z.number().int(),
  carrier: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  items: z.array(
    z.strictObject({
      productId: z.uuid().nullable(),
      name: z.string(),
      unitPriceGrosze: z.number().int(),
      currency: z.string().optional(),
      quantity: z.number().int(),
      photoId: z.string().nullish().describe('/v1/public/photos/<id>; null = none'),
    }),
  ),
  salesTax: productTaxSchema
    .optional()
    .describe(
      'Only for an order collected at a salon in the USA: the tax taken when it was handed over, before that what it would be today. `totalGrosze` of the order is without it',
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
