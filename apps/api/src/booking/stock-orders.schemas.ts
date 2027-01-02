import { z } from 'zod';
import { responseSchema } from '../common/openapi';

/** N75: an order for a supplier — a draft until a person says it was sent. */
const quantity = z.number().int().min(0).max(100_000);
const once = <T extends { productId: string }>(items: T[]) =>
  new Set(items.map((item) => item.productId.toLowerCase())).size === items.length;
const version = z
  .number()
  .int()
  .min(1)
  .describe('The version on the screen; another one in the salon → 409 STOCK_ORDER_CHANGED');

export const saveStockOrderSchema = z.strictObject({
  version: version
    .nullable()
    .describe('The version of the draft on the screen; null = there was no draft yet'),
  supplier: z.string().trim().min(1).max(80).nullable().describe('null = products without one'),
  leadDays: z.number().int().min(0).max(365).describe('How many days a delivery takes'),
  reserveWeeks: z.number().int().min(0).max(52).describe('For how many weeks more'),
  items: z
    .array(
      z.strictObject({
        productId: z.uuid(),
        quantity: quantity.describe('0 = the person does not want it, whatever is suggested'),
      }),
    )
    .max(500)
    .refine(once, { message: 'Each product only once' }),
  packs: z
    .array(z.strictObject({ productId: z.uuid(), packSize: quantity.min(1).nullable() }))
    .max(500)
    .refine(once, { message: 'Each product only once' })
    .optional()
    .describe('Pieces in a box of a product; null = sold to the salon one by one'),
});

export const sentStockOrderSchema = z.strictObject({ version });

const order = z.strictObject({
  id: z.string(),
  supplier: z.string().nullable(),
  status: z.enum(['draft', 'sent']),
  version: z.number().int(),
  leadDays: z.number().int(),
  reserveWeeks: z.number().int(),
  updatedAt: z.iso.datetime(),
  sentAt: z.iso.datetime().nullable().describe('When a person said it was sent'),
  items: z.array(
    z.strictObject({
      productId: z.string().nullable().describe('null when the product was removed later'),
      name: z.string(),
      quantity: z.number().int(),
      received: z.number().int().describe('Pieces that already came with deliveries of this order'),
    }),
  ),
});

export const stockOrdersSchema = responseSchema(
  'StockOrders',
  z.strictObject({
    orders: z
      .array(order)
      .describe('The drafts (one for each supplier) and the orders on the way, newest first'),
    packs: z
      .array(z.strictObject({ productId: z.string(), packSize: z.number().int() }))
      .describe('Products that come in boxes'),
    terms: z
      .array(
        z.strictObject({
          supplier: z.string().nullable(),
          leadDays: z.number().int(),
          reserveWeeks: z.number().int(),
        }),
      )
      .describe('As in the last order of each supplier'),
  }),
);

export type SaveStockOrderInput = z.infer<typeof saveStockOrderSchema>;
export type StockOrdersResponse = z.infer<typeof stockOrdersSchema>;
