import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import { neverExpires } from './us-gift-cards';

/**
 * Owner 27.12.2026: a client orders a gift voucher in the app and pays for it at the salon. Until
 * then there is only an order with a short number; the voucher and its code are made at payment.
 */

/** An unpaid order is kept this long. */
export const ORDER_DAYS = 14;
/** A voucher sold through the app may be used this long from the day it is paid for. */
export const VALID_MONTHS = 12;
/** Unpaid orders one client may have in one salon. */
export const MAX_WAITING_ORDERS = 3;

export const DEFAULT_VOUCHER_SETTINGS = {
  enabled: false,
  presetsGrosze: [10_000, 20_000, 30_000, 40_000],
  minGrosze: 5_000,
  maxGrosze: 200_000,
};

const money = (what: string) =>
  z.number().int().describe(`${what}, in hundredths of the salon currency`);
/** Whole units of the currency only. */
const wholeAmount = z.number().int().min(100).max(10_000_000).multipleOf(100);
const line = (max: number) => z.string().trim().min(1).max(max);

// ── Requests ─────────────────────────────────────────────

export const updateVoucherSettingsSchema = z
  .strictObject({
    enabled: z.boolean(),
    presetsGrosze: z.array(wholeAmount).min(1).max(4),
    minGrosze: wholeAmount,
    maxGrosze: wholeAmount,
  })
  .refine((v) => v.minGrosze <= v.maxGrosze, {
    path: ['maxGrosze'],
    message: 'must not be less than minGrosze',
  })
  .refine((v) => new Set(v.presetsGrosze).size === v.presetsGrosze.length, {
    path: ['presetsGrosze'],
    message: 'must not repeat',
  });
export type UpdateVoucherSettingsInput = z.infer<typeof updateVoucherSettingsSchema>;

export const createVoucherOrderSchema = z.strictObject({
  slug: z.string().trim().min(1).max(100),
  amountGrosze: wholeAmount,
  /** Left out or null = for myself. */
  gift: z
    .strictObject({
      to: line(60),
      message: line(200).nullable().optional(),
      from: line(60).nullable().optional(),
    })
    .nullable()
    .optional(),
  /** Asked only when the client has no card in any salon yet; a salon's own card wins. */
  buyerName: line(80).optional(),
});
export type CreateVoucherOrderInput = z.infer<typeof createVoucherOrderSchema>;

export const payVoucherOrderSchema = z.strictObject({
  paymentMethod: z.enum(['cash', 'card', 'blik']),
});
export type PayVoucherOrderInput = z.infer<typeof payVoucherOrderSchema>;

// ── Responses: the salon ─────────────────────────────────

export const voucherSettingsSchema = responseSchema(
  'GiftVoucherSettings',
  z.strictObject({
    enabled: z.boolean().describe('Clients can order gift vouchers in the app; off by default'),
    presetsGrosze: z.array(money('An amount offered as a button')),
    minGrosze: money('The smallest amount the client may type'),
    maxGrosze: money('The largest amount the client may type'),
  }),
);
export type VoucherSettingsResponse = z.infer<typeof voucherSettingsSchema>;

export const VOUCHER_ORDER_STATUSES = ['waiting', 'paid', 'cancelled', 'expired'] as const;

const salonOrder = z.strictObject({
  id: z.string(),
  number: z.number().int().describe('What the client says at the till'),
  clientName: z.string(),
  amountGrosze: money('To take from the client'),
  gift: z.boolean().describe('true = as a gift; who it is for and the wish stay with the client'),
  date: z.string().describe('The day it was ordered, YYYY-MM-DD in the salon’s own time'),
  time: z.string().describe('HH:MM in the salon’s own time'),
  status: z.enum(VOUCHER_ORDER_STATUSES),
});

export const voucherOrderSchema = responseSchema('GiftVoucherOrder', salonOrder);
export type VoucherOrderResponse = z.infer<typeof voucherOrderSchema>;

export const voucherOrderListSchema = responseSchema(
  'GiftVoucherOrderList',
  z.strictObject({
    currency: z.string().describe('ISO 4217'),
    orders: z.array(salonOrder).describe('Waiting for payment, newest first'),
  }),
);
export type VoucherOrderListResponse = z.infer<typeof voucherOrderListSchema>;

// ── Responses: the client ────────────────────────────────

export const voucherOfferSchema = z.strictObject({
  presetsGrosze: z.array(money('An amount offered as a button')),
  minGrosze: money('The smallest amount to type'),
  maxGrosze: money('The largest amount to type'),
  validMonths: z
    .number()
    .int()
    .nullable()
    .describe('How long the voucher may be used, from the payment; null = no end (USA)'),
});
export type VoucherOffer = z.infer<typeof voucherOfferSchema>;

/** What clients are offered; null while the salon does not sell vouchers in the app. */
export function voucherOffer(
  settings: VoucherSettingsResponse | null | undefined,
  salon: { country: string },
): VoucherOffer | null {
  if (!settings?.enabled) return null;
  const { presetsGrosze, minGrosze, maxGrosze } = settings;
  return {
    presetsGrosze,
    minGrosze,
    maxGrosze,
    validMonths: neverExpires(salon) ? null : VALID_MONTHS,
  };
}

export const voucherSalonListSchema = responseSchema(
  'ClientVoucherSalonList',
  z.strictObject({
    items: z
      .array(
        z.strictObject({
          slug: z.string(),
          name: z.string(),
          city: z.string(),
          currency: z.string().describe('ISO 4217'),
          visited: z.boolean().describe('true = I have been there; false = only a favourite'),
          rating: z.number().nullable().describe('Average stars; null = no reviews'),
          offer: voucherOfferSchema,
        }),
      )
      .describe('Only salons I visited or marked as favourite that sell gift vouchers in the app'),
  }),
);
export type VoucherSalonListResponse = z.infer<typeof voucherSalonListSchema>;

export const giftCardSchema = z.strictObject({
  to: z.string(),
  message: z.string().nullable(),
  from: z.string().nullable(),
});

export const clientOrderSchema = z.strictObject({
  id: z.string(),
  salonName: z.string(),
  number: z.number().int().describe('Say it at the till'),
  amountGrosze: money('To pay at the salon'),
  currency: z.string().describe('ISO 4217'),
  gift: giftCardSchema.nullable().describe('null = for myself'),
  status: z.enum(VOUCHER_ORDER_STATUSES),
  createdDate: z.string().describe('YYYY-MM-DD in the salon’s own time'),
  expiresDate: z.string().describe('Kept until this day, YYYY-MM-DD in the salon’s own time'),
});
export const clientVoucherOrderSchema = responseSchema('ClientVoucherOrder', clientOrderSchema);
export type ClientVoucherOrderResponse = z.infer<typeof clientOrderSchema>;
