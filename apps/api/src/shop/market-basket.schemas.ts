import { checkoutSeller } from './checkout-seller';
import { z } from 'zod';
import { localeSchema } from '../common/enums.schemas';
import { responseSchema } from '../common/openapi';
import { orderFields } from './shipping.schemas';

export const MAX_BASKET_ITEMS = 50;
const quantity = z.number().int().min(1).max(999);
const revision = z.number().int().nonnegative().describe('The revision of the basket last read');

export const basketItemInput = z.strictObject({
  quantity: z.number().int().min(0).max(999).describe('The new quantity; 0 removes the offer'),
  revision,
});
export const basketPickupInput = z.strictObject({
  pickupAt: z.iso.datetime({ offset: true }),
  revision,
});
export const basketConfirmInput = z.strictObject({
  version: z.uuid().toLowerCase().describe('`calculation.version` the client agrees to'),
});
export const basketOrderInput = basketConfirmInput.extend({
  locale: localeSchema.default('pl').describe('Language of the e-mails'),
});
export type BasketOrderInput = z.infer<typeof basketOrderInput>;
export const basketMergeInput = z.strictObject({
  mergeId: z
    .uuid()
    .toLowerCase()
    .describe('Made by the device once for this guest basket and sent again with every retry'),
  items: z
    .array(z.strictObject({ marketOfferId: z.uuid().toLowerCase(), quantity }))
    .min(1)
    .max(200)
    .refine(
      (rows) => new Set(rows.map((r) => r.marketOfferId)).size === rows.length,
      'Duplicate offer',
    ),
});
export type BasketItemInput = z.infer<typeof basketItemInput>;
export type BasketPickupInput = z.infer<typeof basketPickupInput>;
export type BasketConfirmInput = z.infer<typeof basketConfirmInput>;
export type BasketMergeInput = z.infer<typeof basketMergeInput>;

const reason = z.enum([
  'market_unavailable',
  'seller_unavailable',
  'not_offered',
  'sold_out',
  'not_enough_stock',
]);
export type UnavailableReason = z.infer<typeof reason>;

const line = z.strictObject({
  checkoutSeller,
  marketOfferId: z.uuid(),
  catalogProductId: z.uuid().nullable(),
  name: z.string(),
  variantLabel: z.string().nullable(),
  brand: z.string().nullable(),
  photoId: z.string().nullable().describe('/v1/public/photos/<id>; null = none'),
  seller: z.string(),
  quantity: z.number().int(),
  priceGrosze: z.number().int(),
  previousPriceGrosze: z
    .number()
    .int()
    .nullable()
    .describe('The price before the salon changed it; null = unchanged since added or confirmed'),
  totalGrosze: z.number().int(),
});
const part = z.strictObject({
  salon: z.strictObject({
    slug: z.string(),
    name: z.string(),
    addressLine: z.string(),
    postalCode: z.string(),
    city: z.string(),
  }),
  pickup: z.strictObject({
    at: z.string().nullable().describe('null = the client still has to choose a time'),
    timezone: z.string(),
    lapsed: z.boolean().describe('The time chosen earlier is no longer possible'),
  }),
  items: z.array(line),
  subtotalGrosze: z.number().int().describe('To pay at this salon'),
});
export const marketBasket = responseSchema(
  'MarketBasket',
  z.strictObject({
    revision: z.number().int().describe('Send it with the next change'),
    country: z.string(),
    currency: z.string().nullable().describe('null while the Market is unavailable'),
    parts: z.array(part).describe('One part per salon, only with what can be ordered now'),
    unavailable: z
      .array(
        z.strictObject({
          marketOfferId: z.uuid(),
          name: z.string(),
          salon: z.string(),
          quantity: z.number().int(),
          reason,
        }),
      )
      .describe('Kept in the basket, but not in any total'),
    totalGrosze: z.number().int(),
    calculation: z
      .strictObject({
        version: z.uuid(),
        expiresAt: z.string(),
        confirmed: z
          .boolean()
          .describe('false = the client has to agree to this calculation (again)'),
      })
      .nullable()
      .describe('null = the basket is empty'),
  }),
);
export type MarketBasketResponse = z.infer<typeof marketBasket>;

const skipped = z.array(
  z.strictObject({ marketOfferId: z.uuid(), reason: z.enum(['not_offered', 'basket_full']) }),
);
export type SkippedOffers = z.infer<typeof skipped>;
export const skippedOffers = skipped;
export const mergedMarketBasket = responseSchema(
  'MergedMarketBasket',
  z.strictObject({
    basket: marketBasket,
    skipped: skipped.describe('Offers of the guest basket that were not taken over'),
  }),
);
export type MergedMarketBasketResponse = z.infer<typeof mergedMarketBasket>;

export const marketBasketConflict = responseSchema(
  'MarketBasketConflict',
  z.strictObject({
    error: z.strictObject({
      code: z.string(),
      message: z.string(),
      requestId: z.string().optional(),
    }),
    basket: marketBasket
      .optional()
      .describe('The fresh calculation; absent with INVALID_PICKUP_TIME'),
  }),
);

// A part is an ordinary salon order with everything the client needs to collect it.
const orderPart = orderFields.extend({
  seller: z.string().nullable().describe('null = unknown, or several sellers in an older order'),
  salonName: z.string(),
  salonSlug: z.string(),
  salonAddress: z.string(),
  items: z.array(orderFields.shape.items.element.extend({ brand: z.string().nullable() })),
});
const clientOrder = z.strictObject({
  id: z.uuid(),
  createdAt: z.string(),
  currency: z.string(),
  totalGrosze: z.number().int().describe('All parts as ordered, also cancelled ones'),
  toPayGrosze: z
    .number()
    .int()
    .describe('Still to pay: the parts neither handed over (paid then) nor cancelled'),
  parts: z
    .array(orderPart)
    .describe('One per seller and salon: its own status, pickup and payment'),
});
export type ClientOrderResponse = z.infer<typeof clientOrder>;
export const clientOrders = responseSchema(
  'ClientOrders',
  z.strictObject({ orders: z.array(clientOrder) }),
);
export type ClientOrdersResponse = z.infer<typeof clientOrders>;
export const placedMarketOrder = responseSchema(
  'PlacedMarketOrder',
  z.strictObject({
    order: clientOrder,
    basket: marketBasket.describe('What is left: only lines that were not ordered'),
  }),
);
export type PlacedMarketOrderResponse = z.infer<typeof placedMarketOrder>;
