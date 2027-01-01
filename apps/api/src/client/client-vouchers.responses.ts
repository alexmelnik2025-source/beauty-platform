import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import { clientOrderSchema, giftCardSchema } from '../vouchers/voucher-orders.schemas';
import {
  GIFT_VOUCHER_STATUSES,
  giftVoucherCodeSchema,
  neverExpiresFlag,
} from '../vouchers/vouchers.schemas';

/**
 * "Wallet" (owner 26.12.2026): the gift vouchers in the client's account. Never the salon's
 * words on the voucher (who it is for, notes), who sold it or took a payment, or whose other
 * visits it paid for.
 */

export const addClientVoucherSchema = z.strictObject({
  code: giftVoucherCodeSchema,
  /** Only after an answer with `chooseSalon`: the salon of the voucher. */
  locationId: z.uuid().optional(),
});
export type AddClientVoucherInput = z.infer<typeof addClientVoucherSchema>;

const money = (what: string) =>
  z.number().int().describe(`${what}, in hundredths of the salon currency`);

const clientVoucherSchema = z.strictObject({
  id: z.string(),
  salonName: z.string(),
  code: z.string().describe('Shown at the till: 8 letters and digits'),
  amountGrosze: money('What it was worth when sold'),
  balanceGrosze: money('What is left to use'),
  currency: z.string().describe('ISO 4217'),
  validUntil: z
    .string()
    .nullable()
    .describe('The last day it may be used, YYYY-MM-DD in the salon’s own time; null = no end'),
  neverExpires: neverExpiresFlag,
  status: z
    .enum(GIFT_VOUCHER_STATUSES)
    .describe('As in "Sprawdź bon": active, used, expired or cancelled by the salon'),
  soldDate: z.string().describe('YYYY-MM-DD in the salon’s own time'),
  orderId: z.string().nullable().describe('My order it was made from; null = not ordered by me'),
  gift: giftCardSchema
    .nullable()
    .describe('The card of a voucher ordered as a gift, for the buyer and whoever added it'),
  canGive: z
    .boolean()
    .describe('I bought it as a gift and nobody else has added it: send the code'),
  uses: z
    .array(
      z.strictObject({
        id: z.string(),
        date: z.string().describe('YYYY-MM-DD in the salon’s own time'),
        amountGrosze: money('Paid with the voucher'),
        serviceName: z
          .string()
          .nullable()
          .describe('Only for my own visit; null = paid at the till or for someone else'),
        cashOut: z
          .literal(true)
          .optional()
          .describe('The salon gave the rest in cash (USA); it paid for nothing'),
      }),
    )
    .describe('Payments with the voucher, newest first; undone ones are left out'),
});
export type ClientVoucher = z.infer<typeof clientVoucherSchema>;

export const clientVoucherListSchema = responseSchema(
  'ClientVoucherList',
  z.strictObject({
    items: z.array(clientVoucherSchema).describe('Those that may be used first, then newest'),
    orders: z.array(clientOrderSchema).describe('My orders waiting for payment, newest first'),
  }),
);
export type ClientVoucherListResponse = z.infer<typeof clientVoucherListSchema>;

export const clientVoucherAddedSchema = responseSchema(
  'ClientVoucherAdded',
  z.strictObject({
    voucher: clientVoucherSchema.nullable().describe('null only when a salon must be chosen'),
    chooseSalon: z
      .array(z.strictObject({ locationId: z.string(), name: z.string() }))
      .describe('Several salons have this code: ask which one and send its locationId; else empty'),
  }),
);
export type ClientVoucherAddedResponse = z.infer<typeof clientVoucherAddedSchema>;
