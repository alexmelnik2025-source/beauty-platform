import { z } from 'zod';
import { brandColorField } from '../common/brand-color';
import { responseSchema } from '../common/openapi';
import {
  loyaltyTierStatusSchema,
  loyaltyTransactionTypeSchema,
} from '../loyalty/loyalty.responses';
import { loyaltyModeSchema, loyaltyRewardKindSchema } from '../loyalty/loyalty.schemas';
import { clientReferralSchema } from '../loyalty/referral';

/**
 * "My bonuses" (task 10c): what the client sees of a salon's loyalty program.
 * Never staff notes, who made a change or other clients.
 */

const clientLoyaltyRewardSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  kind: loyaltyRewardKindSchema,
  discountPercent: z.number().int().nullable(),
  freeServiceName: z.string().nullable().describe('free_service only'),
  serviceNames: z.array(z.string()).describe('Only for these services; empty = any'),
  cost: z.number().int().describe('Stamps or points'),
  missing: z.number().describe('Still to collect; 0 = can be taken now'),
  couponValidityDays: z.number().int().nullable(),
});

const clientLoyaltyCouponSchema = z.strictObject({
  id: z.string(),
  code: z.string().describe('Shown at the salon'),
  name: z.string(),
  kind: loyaltyRewardKindSchema,
  discountPercent: z.number().int().nullable(),
  freeServiceName: z.string().nullable(),
  serviceNames: z.array(z.string()),
  status: z.enum(['active', 'used', 'expired']).describe('Cancelled coupons are not shown'),
  expiresAt: z.string().nullable(),
  usedAt: z.string().nullable(),
  createdAt: z.string(),
});

const clientLoyaltyHistorySchema = z.strictObject({
  id: z.string(),
  type: loyaltyTransactionTypeSchema,
  points: z.number().describe('Signed, in `currency`: + earned, − taken back or spent'),
  balanceAfter: z.number(),
  serviceName: z.string().nullable().describe('The visit it was for, if any'),
  appointmentId: z.string().nullable().optional().describe('My visit it was for, to open it'),
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
});

export const clientLoyaltyCardSchema = z.strictObject({
  // name: the salon as clients know it (its online-booking place), not the legal name.
  organization: z.strictObject({ id: z.string(), name: z.string() }),
  bookingSlug: z.string().nullable().describe('A location of the salon that takes online booking'),
  brandColor: brandColorField.optional(),
  currency: z
    .string()
    .describe('ISO 4217 of the bonuses; the amounts in earning are in hundredths of it'),
  enabled: z
    .boolean()
    .describe('false: the salon switched the program off; coupons already taken are shown'),
  mode: loyaltyModeSchema,
  balance: z.number().describe('Salon bonus balance in `currency`'),
  lifetimeEarned: z.number(),
  // Optional in the contract, like `referral` below.
  spending: z
    .strictObject({
      percent: z.number().int().describe('Bonuses pay at most this share of a visit; 0 = nothing'),
      minimumBalance: z.number().describe('What must be collected before they may be used'),
      missing: z.number().describe('Still to collect until then; 0 = enough already'),
      partly: z.boolean().describe('Not every service or product may be paid with bonuses'),
    })
    .nullable()
    .optional()
    .describe('How my bonuses may be spent now; null = the salon has the program off'),
  earning: z.strictObject({
    cashbackPercent: z.number().int().optional(),
    cashbackVaries: z
      .boolean()
      .optional()
      .describe('Some services give another percentage than cashbackPercent'),
    validityMonths: z.number().int().nullable().optional(),
    stampsPerVisit: z.number().int(),
    pointsPerUnit: z.number().int(),
    spendUnitGrosze: z.number().int(),
    minSpendGrosze: z.number().int(),
    pointsValidityDays: z.number().int().nullable(),
  }),
  next: z
    .strictObject({
      rewardId: z.string(),
      missing: z.number().describe('Stamps or points still to collect'),
      visits: z
        .number()
        .int()
        .nullable()
        .describe('stamps mode: paid visits still needed; null in points mode'),
    })
    .nullable()
    .describe('The cheapest reward that cannot be taken yet; null when all can'),
  rewards: z.array(clientLoyaltyRewardSchema).describe('Cheapest first'),
  coupons: z.array(clientLoyaltyCouponSchema).describe('Active first, then newest; at most 20'),
  history: z.array(clientLoyaltyHistorySchema).describe('Newest first, at most 30'),
  accounts: z
    .array(
      z.strictObject({
        currency: z.string().describe('ISO 4217'),
        balance: z.number(),
        lifetimeEarned: z.number(),
        missing: z.number().describe('Still to collect before these may be used; 0 = enough'),
        reserved: z
          .number()
          .optional()
          .describe('Kept for coming visits; not in `balance`, which may be spent now'),
        reservedFor: z
          .array(
            z.strictObject({
              appointmentId: z.string(),
              amount: z.number(),
              date: z.string().describe('The day of the visit at the salon, YYYY-MM-DD'),
              serviceName: z.string(),
            }),
          )
          .optional()
          .describe('The visits the reserved bonuses are kept for, the nearest first'),
        expiring: z
          .strictObject({
            amount: z.number(),
            date: z.string().describe('The last day at the salon, YYYY-MM-DD'),
          })
          .nullable()
          .optional()
          .describe('What of `balance` goes off next; null = nothing has an end date'),
        history: z.array(clientLoyaltyHistorySchema).describe('Newest first, at most 30'),
      }),
    )
    .optional()
    .describe(
      'A balance per currency of the salon’s branches, never added up or converted; the first ' +
        'one is also in the fields of the card itself',
    ),
  tier: loyaltyTierStatusSchema.nullable().describe('My tier in this salon; null = no tiers'),
  tiers: z
    .array(
      z.strictObject({
        name: z.string(),
        threshold: z.number().int().describe('Visits or hundredths of `tier.currency`'),
        discountPercent: z.number().int(),
        bonusTenths: z.number().int().describe('10 = ×1, 15 = ×1.5'),
      }),
    )
    .optional()
    .describe('Every tier of the salon, the lowest first; empty = no tiers'),
  bonuses: z
    .array(
      z.strictObject({
        name: z.string(),
        staffNames: z.array(z.string()).describe('Empty = at every specialist'),
        weekdays: z.array(z.number().int()).describe('ISO weekdays, 1 = Monday; empty = every day'),
        multiplier: z.number().int(),
        extraPoints: z.number().int(),
        withinDays: z
          .number()
          .int()
          .nullable()
          .describe('Only when back within this many days of the previous paid visit'),
      }),
    )
    .describe('Extra stamps or points the salon gives (task 19); empty when the program is off'),
  // Optional in the contract so that an app built for it also reads an answer without the field.
  referral: clientReferralSchema
    .nullable()
    .optional()
    .describe('"Refer a friend": my code and who came with it; null = the salon has it off'),
});
export type ClientLoyaltyCard = z.infer<typeof clientLoyaltyCardSchema>;

export const clientLoyaltySchema = responseSchema(
  'ClientLoyalty',
  z.strictObject({ items: z.array(clientLoyaltyCardSchema) }),
);
export type ClientLoyaltyResponse = z.infer<typeof clientLoyaltySchema>;
