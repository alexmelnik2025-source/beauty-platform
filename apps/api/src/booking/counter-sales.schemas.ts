import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import { ratePercentSchema } from '../reports/sales-tax';
import { localDateSchema } from '../scheduling/scheduling.schemas';
import { giftVoucherCodeSchema } from '../vouchers/vouchers.schemas';

/** How a client pays at the counter. */
const restMethod = z.enum(['cash', 'card', 'blik']);
const method = restMethod.or(z.literal('voucher'));
const voucherGrosze = z
  .number()
  .int()
  .min(1)
  .max(10_000_000)
  .optional()
  .describe('The amount covered by the voucher as shown at checkout, in grosze');
/** As PostgreSQL returns it, so ids can be compared. */
const uuid = z.uuid().toLowerCase();
const money = (what: string) => z.number().int().describe(`${what}, in grosze`);

export const counterSaleInputSchema = z
  .strictObject({
    items: z
      .array(
        z.strictObject({
          productId: uuid,
          quantity: z.number().int().min(1).max(99),
          unitPriceGrosze: z.number().int().min(0).describe('The price on the screen'),
          available: z
            .number()
            .int()
            .min(0)
            .nullable()
            .describe('The free pieces on the screen; null = not counted'),
        }),
      )
      .min(1)
      .max(50)
      .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, {
        message: 'Each product only once',
      }),
    paymentMethod: method
      .nullable()
      .describe('null = the client pays with the visit in `appointmentId`, which is not paid yet'),
    voucherCode: giftVoucherCodeSchema.optional(),
    voucherGrosze,
    restMethod: restMethod.optional(),
    saleStaffId: z
      .uuid()
      .nullable()
      .optional()
      .describe('Owner and manager only: an active specialist, or null for the salon (default)'),
    appointmentId: z
      .uuid()
      .optional()
      .describe("Sold to the client of this visit of today; a specialist's own visit only"),
    customerId: z
      .uuid()
      .optional()
      .describe('Sold to another client; only for those who see the client list'),
    totalGrosze: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        'What the screen said the client pays, with the sales tax in the USA. Another sum on the server → 409 PRICE_CHANGED, left out while there is tax → 409 SALES_TAX_ADDED, and nothing is sold. Not for products put on the bill of a visit',
      ),
  })
  .refine((v) => v.paymentMethod !== null || v.totalGrosze === undefined, {
    path: ['totalGrosze'],
    message: 'The client pays with the visit',
  })
  .refine(
    (v) => {
      if (v.paymentMethod !== 'voucher')
        return (
          v.voucherCode === undefined && v.voucherGrosze === undefined && v.restMethod === undefined
        );
      const total =
        v.totalGrosze ??
        v.items.reduce((sum, item) => sum + item.unitPriceGrosze * item.quantity, 0);
      return (
        !!v.voucherCode &&
        v.voucherGrosze !== undefined &&
        v.voucherGrosze <= total &&
        (v.restMethod !== undefined) === v.voucherGrosze < total
      );
    },
    {
      path: ['voucherCode'],
      message: 'A voucher needs its code, amount and a payment method for any remainder',
    },
  )
  .refine((v) => !(v.appointmentId && v.customerId), {
    path: ['customerId'],
    message: 'Either a visit or a client',
  })
  .refine((v) => v.paymentMethod !== null || v.appointmentId, {
    path: ['paymentMethod'],
    message: 'Required without a visit',
  })
  .refine((v) => v.paymentMethod !== null || v.saleStaffId === undefined, {
    path: ['saleStaffId'],
    message: "A sale on the bill of a visit is credited to the visit's specialist",
  });
export type CounterSaleInput = z.infer<typeof counterSaleInputSchema>;

export const counterSaleSchema = responseSchema(
  'CounterSale',
  z.strictObject({
    id: z.string().nullable().describe('null when the products went on the bill of the visit'),
    appointmentId: z.string().nullable().describe('The visit whose bill has the products'),
    totalGrosze: money('What the client pays, with the sales tax in the USA'),
    salesTaxGrosze: money('Sales tax in totalGrosze; left out when there is none').optional(),
    paymentMethod: method.nullable(),
    voucherGrosze,
    restMethod: restMethod.optional(),
    sellerName: z.string().nullable().describe('Who is credited; null = the salon'),
    lines: z.array(
      z.strictObject({
        saleId: z.string(),
        productId: z.string(),
        name: z.string(),
        quantity: z.number().int(),
        totalGrosze: money('Quantity × price'),
        remaining: z.number().int().nullable().describe('Free pieces left; null = not counted'),
      }),
    ),
  }),
);
export type CounterSaleResponse = z.infer<typeof counterSaleSchema>;

export const cancelledCounterSaleSchema = responseSchema(
  'CancelledCounterSale',
  z.strictObject({ id: z.string(), cancelledAt: z.string() }),
);
export type CancelledCounterSale = z.infer<typeof cancelledCounterSaleSchema>;

export const counterProductsSchema = responseSchema(
  'CounterProducts',
  z.strictObject({
    salesTaxPercent: ratePercentSchema
      .optional()
      .describe(
        'Only in the USA: added on top of the whole sale and rounded once, half up, to a cent. 0 = not taxed',
      ),
    products: z.array(
      z.strictObject({
        id: z.string(),
        name: z.string(),
        priceGrosze: money('Price of one'),
        available: z
          .number()
          .int()
          .nullable()
          .describe('Pieces in stock without those put aside for clients; null = not counted'),
        barcode: z.string().nullable(),
        catalogProductId: z.string().nullable().describe('The catalogue card with the photo'),
      }),
    ),
  }),
);
export type CounterProducts = z.infer<typeof counterProductsSchema>;

export const counterClientsSchema = responseSchema(
  'CounterClients',
  z.strictObject({
    visits: z.array(
      z.strictObject({
        appointmentId: z.string(),
        customerId: z.string(),
        name: z.string(),
        start: z.string(),
        serviceName: z.string(),
        staffName: z.string(),
        onBill: z
          .boolean()
          .describe('The visit took place and is not paid: products can be added to its bill'),
      }),
    ),
  }),
);
export type CounterClients = z.infer<typeof counterClientsSchema>;

export const daySalesQuerySchema = z.object({ date: localDateSchema });
export const daySalesSchema = responseSchema(
  'DaySales',
  z.strictObject({
    date: z.string(),
    currency: z.string(),
    totalGrosze: money('All the sales below'),
    salesTaxGrosze: money('Sales tax (USA) in totalGrosze; left out when there is none').optional(),
    sales: z
      .array(
        z.strictObject({
          id: z.string(),
          kind: z.enum(['counter', 'order']),
          at: z.string(),
          time: z.string().describe("HH:MM in the salon's time"),
          items: z.array(
            z.strictObject({
              name: z.string(),
              quantity: z.number().int(),
              amountGrosze: money('Quantity × price'),
            }),
          ),
          totalGrosze: money('Total; an order includes its delivery'),
          salesTaxGrosze: money('Sales tax in totalGrosze; left out when there is none').optional(),
          voucherGrosze,
          paymentMethod: z
            .enum(['cash', 'card', 'blik', 'transfer', 'other', 'voucher'])
            .describe(
              'Payment of the remainder, voucher for full coverage. Pickup tender as recorded at handover; courier and legacy orders count as "other"',
            ),
          sellerName: z.string().nullable().describe('null = the salon'),
          recordedByName: z.string().nullable().describe('Who recorded it; null for an order'),
        }),
      )
      .describe('Newest first'),
  }),
);
export type DaySales = z.infer<typeof daySalesSchema>;
