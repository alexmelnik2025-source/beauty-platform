import { z } from 'zod';
import { publicAppointmentSchema } from '../booking/public-booking.responses';
import { localeSchema } from '../common/enums.schemas';
import { visitTaxFields } from '../reports/sales-tax';
import { responseSchema } from '../common/openapi';

export const visitBonusSchema = responseSchema(
  'VisitBonus',
  z.strictObject({ availableGrosze: z.number().int() }),
);

export const clientPersonSchema = responseSchema(
  'ClientPerson',
  z.strictObject({
    id: z.string(),
    email: z.string(),
    locale: localeSchema,
    receiveVisitSummary: z
      .boolean()
      .describe(
        '«Czym Cię stylizowaliśmy»: false = the client turned off the list of products used at a visit (email and push)',
      ),
    birthday: z
      .string()
      .nullable()
      .describe(
        '"Mój dzień urodzin": the day and month the client typed ("MM-DD", no year); null = not given',
      ),
  }),
);
export type PersonResponse = z.infer<typeof clientPersonSchema>;

/** Task 180d: what the booking form fills in for a signed-in client. */
export const clientContactSchema = responseSchema(
  'ClientContact',
  z.strictObject({
    email: z.string(),
    name: z
      .string()
      .nullable()
      .describe('From the latest salon card of this email; null when none'),
    phone: z
      .string()
      .nullable()
      .describe('From the latest salon card of this email; null when none'),
  }),
);
export type ClientContactResponse = z.infer<typeof clientContactSchema>;

export const clientCodeSentSchema = responseSchema(
  'ClientCodeSent',
  z.strictObject({ codeExpiresAt: z.string() }),
);

export const clientSignInSchema = responseSchema(
  'ClientSignIn',
  z.strictObject({
    person: clientPersonSchema,
    expiresAt: z.string(),
    token: z
      .string()
      .optional()
      .describe(
        'Mobile only: keep it in the Keychain/Keystore and send as `Authorization: Bearer`',
      ),
  }),
);
export type ClientSignInResponse = z.infer<typeof clientSignInSchema>;

export const clientAppointmentSchema = responseSchema(
  'ClientAppointment',
  publicAppointmentSchema.extend({
    bookAgain: z
      .strictObject({ slug: z.string(), serviceId: z.string(), staffId: z.string().nullable() })
      .nullable()
      .describe(
        'Same service and staff member again; null when the salon no longer takes it online',
      ),
    coupons: z
      .array(
        z.strictObject({
          id: z.string(),
          code: z.string(),
          name: z.string(),
          discountGrosze: z.number().int(),
        }),
      )
      .describe('Loyalty coupons used on this visit'),
    availableBonusGrosze: z.number().int().optional(),
    reservedBonusGrosze: z.number().int().optional(),
    paidBonusGrosze: z.number().int().optional(),
    payment: z
      .strictObject({
        bonusGrosze: z.number().int().describe('Paid with salon bonuses'),
        earnedBonusGrosze: z.number().int().describe('Salon bonuses credited for this visit'),
        vouchers: z
          .array(
            z.strictObject({
              id: z.string(),
              amountGrosze: z.number().int().describe('Paid for this visit'),
              balanceGrosze: z.number().int().describe('Left on the voucher now'),
            }),
          )
          .describe('Only vouchers in my account'),
        otherVouchersGrosze: z
          .number()
          .int()
          .optional()
          .describe('Paid with vouchers that are not in my account; left out when nothing was'),
      })
      .optional()
      .describe('Of a completed and paid visit (not in lists), from the salon’s ledger'),
    receipt: z
      .strictObject({
        items: z
          .array(
            z.strictObject({
              name: z.string(),
              quantity: z.number().int(),
              amountGrosze: z.number().int().describe('Quantity × price, before discounts'),
            }),
          )
          .describe('Services, then products'),
        discountGrosze: z.number().int().describe('Discounts; 0 = none'),
        bonusGrosze: z.number().int().describe('Paid with salon bonuses; 0 = none'),
        subtotalGrosze: z.number().int().describe('Items − discounts − bonuses, without tax'),
        ...visitTaxFields,
        tipGrosze: z.number().int(),
        totalGrosze: z.number().int().describe('Subtotal + sales tax + tip, also with vouchers'),
        method: z
          .string()
          .nullable()
          .describe('cash, card, blik, transfer, other, mixed or voucher; null = not said'),
      })
      .optional()
      .describe('Only from a salon in the USA, of a completed and paid visit (not in lists)'),
    canRate: z
      .boolean()
      .describe(
        '«Oceń» in «Historia»: the visit can be reviewed now (the salon collects reviews, it took place at most 30 days ago) and has no review yet',
      ),
  }),
);
export type ClientAppointmentResponse = z.infer<typeof clientAppointmentSchema>;

export const clientAppointmentListSchema = responseSchema(
  'ClientAppointmentList',
  z.strictObject({ items: z.array(clientAppointmentSchema) }),
);

/** Task 292: "Twoje wizyty" — how the client has been coming, over all salons and all time. */
export const clientVisitSummarySchema = responseSchema(
  'ClientVisitSummary',
  z.strictObject({
    completed: z.number().int().describe('Visits that took place, in every salon'),
    salons: z.number().int().describe('Salons where at least one visit took place'),
    firstVisitAt: z
      .string()
      .nullable()
      .describe('Start of the first visit that took place; null when none'),
    spent: z
      .array(
        z.strictObject({
          currency: z.string(),
          amountGrosze: z.number().int().describe('Paid visits: price minus loyalty discounts'),
          visits: z.number().int().describe('Paid visits in this currency'),
        }),
      )
      .describe('What the paid visits cost, per currency, most first; empty when none'),
  }),
);
export type ClientVisitSummaryResponse = z.infer<typeof clientVisitSummarySchema>;
