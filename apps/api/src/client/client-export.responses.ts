import { exportedCounterSales, visitExportFields } from '../booking/visit-export';
import { marketChoice } from './client-market';
import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import {
  appointmentSourceSchema,
  appointmentStatusSchema,
  cancelledBySchema,
  localeSchema,
} from '../common/enums.schemas';
import { loyaltyTransactionTypeSchema } from '../loyalty/loyalty.responses';
import { visitDrinkSchema, visitMoodSchema } from '../booking/visit-wishes';
import { exportedOrder } from '../shop/order-export';
import { RESERVATION_STATUSES } from '../shop/shop.schemas';
import { giftCardSchema, VOUCHER_ORDER_STATUSES } from '../vouchers/voucher-orders.schemas';
import { GIFT_VOUCHER_STATUSES } from '../vouchers/vouchers.schemas';
import { waitlistStatusSchema } from '../waitlist/waitlist.responses';

/**
 * "Download my data" (task 40, GDPR right of access and portability): everything the salons on
 * the platform keep about the signed-in client, found by the confirmed email. Not included:
 * the salon's internal notes and tags, who on the team did what, other clients.
 */

const exportVisitSchema = z.strictObject({
  id: z.string(),
  salon: z.string().describe('The salon place (location) name'),
  date: z.string().describe('Local date at the salon, YYYY-MM-DD'),
  time: z.string().describe('Local wall-clock time at the salon, HH:MM'),
  timezone: z.string().optional().describe('IANA time zone of the visit location'),
  start: z.string().describe('Instant, ISO 8601 UTC'),
  durationMinutes: z.number().int(),
  service: z.string(),
  staff: z.string(),
  status: appointmentStatusSchema,
  source: appointmentSourceSchema,
  priceGrosze: z.number().int().describe('Hundredths of the currency'),
  discountGrosze: z.number().int(),
  currency: z.string().describe('ISO 4217'),
  paid: z.boolean(),
  cancelledBy: cancelledBySchema.nullable(),
  cancelReason: z.string().nullable(),
  bookedAt: z.string(),
  ...visitExportFields,
  // Task 617: everything else the client typed or did around the visit.
  wishes: z
    .strictObject({
      mood: visitMoodSchema.nullable(),
      drink: visitDrinkSchema.nullable(),
      note: z.string().nullable(),
    })
    .describe('What the client asked for this visit (task 80)'),
  review: z
    .strictObject({
      rating: z.number().int(),
      text: z.string().nullable(),
      reply: z.string().nullable().describe('The salon’s public answer'),
      at: z.string(),
    })
    .nullable(),
  products: z
    .array(
      z.strictObject({
        name: z.string(),
        quantity: z.number().int(),
        unitPriceGrosze: z.number().int(),
        status: z.enum(RESERVATION_STATUSES),
        reservedAt: z.string(),
      }),
    )
    .describe('Products put aside for this visit (Q3)'),
});

const exportWaitlistSchema = z.strictObject({
  salon: z.string(),
  date: z.string().describe('The day the client waits for, YYYY-MM-DD'),
  service: z.string(),
  staff: z.string().nullable().describe('null: any specialist'),
  name: z.string(),
  phone: z.string().nullable(),
  status: waitlistStatusSchema,
  createdAt: z.string(),
});

const exportSessionSchema = z.strictObject({
  clientType: z.enum(['web', 'mobile']),
  userAgent: z.string().nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string(),
  expiresAt: z.string(),
});

const exportConsentSchema = z.strictObject({
  type: z.enum(['booking_terms', 'marketing']),
  version: z.string().describe('Version of the text the client saw'),
  granted: z.boolean(),
  ip: z.string().nullable(),
  at: z.string(),
});

const exportLoyaltySchema = z.strictObject({
  currency: z.string().optional().describe('ISO 4217 of the bonuses in this salon'),
  balance: z.number().describe('Bonus balance in `currency`'),
  lifetimeEarned: z.number(),
  history: z.array(
    z.strictObject({
      type: loyaltyTransactionTypeSchema,
      points: z.number(),
      balanceAfter: z.number(),
      expiresAt: z.string().nullable(),
      at: z.string(),
    }),
  ),
  coupons: z.array(
    z.strictObject({
      code: z.string(),
      name: z.string(),
      status: z.enum(['active', 'used', 'expired', 'cancelled']),
      expiresAt: z.string().nullable(),
      usedAt: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});

const exportSalonSchema = z.strictObject({
  // The salon as clients know it (its first place), and the company that keeps the data.
  salon: z.string(),
  company: z.string().describe('The data controller: the organization (company) name'),
  client: z
    .strictObject({
      name: z.string(),
      phone: z.string(),
      email: z.string().nullable(),
      locale: localeSchema,
      birthday: z
        .string()
        .nullable()
        .describe('"MM-DD", no year, if the salon or the client wrote it down (task 240)'),
      createdAt: z.string(),
      wishes: z
        .strictObject({
          mood: visitMoodSchema.nullable(),
          drink: visitDrinkSchema.nullable(),
          note: z.string().nullable(),
        })
        .describe('The standing wishes the salon remembers from the last visit (task 80)'),
    })
    .nullable()
    .describe('null: the client only waits for a time here and has no card yet (task 617)'),
  consents: z.array(exportConsentSchema).describe('Oldest first'),
  counterSales: exportedCounterSales,
  visits: z.array(exportVisitSchema).describe('Newest first'),
  loyalty: z.array(exportLoyaltySchema).describe('Loyalty cards in this salon (one per program)'),
  waitlist: z
    .array(exportWaitlistSchema)
    .describe('Task 617: the client’s waiting-list entries in this salon, by the confirmed e-mail'),
});
export type ClientExportSalon = z.infer<typeof exportSalonSchema>;

export const clientExportSchema = responseSchema(
  'ClientDataExport',
  z.strictObject({
    exportedAt: z.string(),
    market: marketChoice.optional(),
    person: z.strictObject({
      email: z.string(),
      locale: localeSchema,
      birthday: z
        .string()
        .nullable()
        .describe('"Mój dzień urodzin": "MM-DD" typed by the client in the app; null = none'),
      createdAt: z.string(),
    }),
    salons: z.array(exportSalonSchema),
    vouchers: z
      .array(
        z.strictObject({
          salon: z.string(),
          code: z.string(),
          amountGrosze: z.number().int(),
          balanceGrosze: z.number().int(),
          currency: z.string(),
          validUntil: z.string().nullable(),
          soldDate: z.string(),
          status: z.enum(GIFT_VOUCHER_STATUSES),
          gift: giftCardSchema.nullable(),
          payments: z.array(
            z.strictObject({
              date: z.string(),
              amountGrosze: z.number().int(),
              service: z.string().nullable().describe('Only for my own visits'),
            }),
          ),
        }),
      )
      .describe('Gift vouchers in the client’s account, as in the "Wallet" of the app'),
    voucherOrders: z
      .array(
        z.strictObject({
          salon: z.string(),
          number: z.number().int(),
          name: z.string().describe('The name the salon saw'),
          status: z.enum(VOUCHER_ORDER_STATUSES),
          amountGrosze: z.number().int(),
          currency: z.string(),
          gift: giftCardSchema.nullable(),
          orderedAt: z.string(),
        }),
      )
      .describe('Gift vouchers I ordered in the app, paid or not'),
    favorites: z
      .array(z.strictObject({ salon: z.string(), since: z.string() }))
      .describe('Task 617: salons the client marked as favorite'),
    favoriteSpecialists: z
      .array(z.strictObject({ specialist: z.string(), salon: z.string(), since: z.string() }))
      .describe('Specialists the client marked as favorite'),
    invibWorks: z
      .array(
        z.strictObject({
          specialist: z.string(),
          salon: z.string(),
          answer: z.string(),
          askedAt: z.string().nullable(),
          answeredAt: z.string().nullable(),
        }),
      )
      .optional()
      .describe('Photos from visits the client was asked to let show in InVib'),
    searchAlerts: z
      .array(
        z.strictObject({
          q: z.string().nullable(),
          date: z.string(),
          status: z.string(),
          createdAt: z.string(),
        }),
      )
      .describe('Searches the client asked to be told about; their place is not kept'),
    basket: z
      .array(
        z.strictObject({
          product: z.string(),
          salon: z.string(),
          quantity: z.number().int(),
          priceGrosze: z.number().int(),
          currency: z.string(),
          addedAt: z.string(),
          pickupAt: z.string().nullable(),
        }),
      )
      .describe('Task A19L: the client’s Market basket, with the prices last shown'),
    orders: z
      .array(exportedOrder.extend({ orderId: z.uuid() }))
      .describe('Task A21: shop orders, a row per salon; rows ordered at once share `orderId`'),
    bookingBans: z
      .array(
        z.strictObject({
          company: z.string(),
          rule: z
            .enum(['phone_only', 'approval'])
            .describe('phone_only: books by phone; approval: the salon confirms each booking'),
          since: z.string().describe('YYYY-MM-DD'),
          until: z.string().describe('YYYY-MM-DD, deleted then'),
        }),
      )
      .describe(
        'Limits on online booking that salons kept when an earlier account with this e-mail was deleted: an irreversible mark of the e-mail, without a name or a phone',
      ),
    sessions: z
      .array(exportSessionSchema)
      .describe('Task 617: where the client is signed in right now (no tokens)'),
  }),
);
export type ClientExportResponse = z.infer<typeof clientExportSchema>;
