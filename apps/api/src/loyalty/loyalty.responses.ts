import { z } from 'zod';
import type { LoyaltyTransactionType } from '../generated/prisma/client';
import { responseSchema } from '../common/openapi';
import {
  loyaltyModeSchema,
  loyaltyRewardKindSchema,
  loyaltyTierBasisSchema,
} from './loyalty.schemas';

export const loyaltyTransactionTypeSchema = z.enum([
  'earn',
  'reverse',
  'redeem',
  'adjust',
  'expire',
] satisfies LoyaltyTransactionType[]);

// Optional in the contract: an app may talk to a server that does not say it yet.
const bonusCurrencyField = z
  .string()
  .optional()
  .describe('ISO 4217 of these salon bonuses: 1 bonus = 1 unit of it');
// Owner 01.01.2027: bonuses are in the currency of the branch, the numbers of the program are the
// same in all of them.
const currenciesField = z
  .array(z.string())
  .optional()
  .describe('ISO 4217 of every branch of the company; `currency` is the first');

export const loyaltyProgramSchema = responseSchema(
  'LoyaltyProgram',
  z.strictObject({
    cashbackPercent: z.number().int().optional(),
    validityMonths: z.number().int().nullable().optional(),
    spendPercent: z.number().int().optional(),
    minimumBalanceGrosze: z.number().int().optional(),
    spendServices: z.boolean().optional(),
    spendProducts: z.boolean().optional(),
    spendServiceIds: z.array(z.string()).optional(),
    spendProductIds: z.array(z.string()).optional(),
    enabled: z.boolean(),
    mode: loyaltyModeSchema.describe('Legacy client display mode. Accrual uses cashbackPercent.'),
    stampsPerVisit: z.number().int().describe('stamps mode: stamps for one paid visit'),
    pointsPerUnit: z
      .number()
      .int()
      .describe('points mode: points for every full spendUnitGrosze of the visit price'),
    spendUnitGrosze: z.number().int().describe('Hundredths of the location currency: 50.00 = 5000'),
    minSpendGrosze: z.number().int().describe('Cheaper visits earn nothing'),
    pointsValidityDays: z.number().int().nullable().describe('null = points never expire'),
    maxDiscountPercent: z.number().int(),
    allowStacking: z.boolean().describe('Several discounts on one visit'),
    marketplaceEnabled: z.boolean().describe('Only a flag until the marketplace exists'),
    earnRules: z
      .array(
        z.strictObject({
          serviceId: z.string(),
          serviceName: z.string(),
          locationId: z.string(),
          points: z
            .number()
            .int()
            .describe('Cashback percentage for this service (0–50); overrides cashbackPercent'),
        }),
      )
      .describe('Only services of the locations the caller can see'),
    version: z.number().int().describe('0 = never saved, these are the defaults'),
    currency: bonusCurrencyField,
    currencies: currenciesField,
  }),
);
export type LoyaltyProgramResponse = z.infer<typeof loyaltyProgramSchema>;

export const loyaltyTransactionSchema = responseSchema(
  'LoyaltyTransaction',
  z.strictObject({
    id: z.string(),
    customer: z.strictObject({ id: z.string(), name: z.string() }),
    type: loyaltyTransactionTypeSchema,
    points: z.number().describe('Signed salon bonuses in `currency`, including fractional bonuses'),
    currency: bonusCurrencyField,
    balanceAfter: z.number(),
    appointmentId: z.string().nullable(),
    reversesId: z.string().nullable().describe('reverse: the entry it takes back'),
    expiresAt: z.string().nullable(),
    actorUserId: z.string().nullable(),
    note: z.string().nullable(),
    createdAt: z.string(),
  }),
);
export type LoyaltyTransactionResponse = z.infer<typeof loyaltyTransactionSchema>;

export const loyaltyTransactionListSchema = responseSchema(
  'LoyaltyTransactionList',
  z.array(loyaltyTransactionSchema),
);

export const loyaltyRewardSchema = responseSchema(
  'LoyaltyReward',
  z.strictObject({
    id: z.string(),
    name: z.string(),
    kind: loyaltyRewardKindSchema,
    discountPercent: z.number().int().nullable().describe('discount_percent only'),
    freeServiceId: z.string().nullable().describe('free_service only'),
    cost: z.number().int().describe('Stamps or points'),
    serviceIds: z.array(z.string()).describe('The coupon works only for these; empty = any'),
    couponValidityDays: z.number().int().nullable().describe('null = no limit'),
    sortOrder: z.number().int(),
    archivedAt: z.string().nullable().describe('Removed from the catalogue; coupons stay valid'),
    version: z.number().int(),
  }),
);
export type LoyaltyRewardResponse = z.infer<typeof loyaltyRewardSchema>;

export const loyaltyRewardListSchema = responseSchema(
  'LoyaltyRewardList',
  z.array(loyaltyRewardSchema),
);

export const loyaltyCouponSchema = responseSchema(
  'LoyaltyCoupon',
  z.strictObject({
    id: z.string(),
    code: z.string().describe('Shown by the client at the salon, e.g. "K7QM-4XTB"'),
    rewardId: z.string().nullable().describe('Null for a birthday gift'),
    name: z.string(),
    kind: loyaltyRewardKindSchema,
    discountPercent: z.number().int().nullable(),
    freeServiceId: z.string().nullable(),
    serviceIds: z.array(z.string()),
    cost: z.number().int().describe('Stamps or points it took'),
    status: z
      .enum(['active', 'used', 'cancelled', 'expired'])
      .describe('expired = active but past expiresAt'),
    expiresAt: z.string().nullable(),
    usedAt: z.string().nullable(),
    usedAppointmentId: z.string().nullable(),
    cancelledAt: z.string().nullable(),
    createdAt: z.string(),
    version: z.number().int(),
  }),
);
export type LoyaltyCouponResponse = z.infer<typeof loyaltyCouponSchema>;

export const loyaltyTiersSchema = responseSchema(
  'LoyaltyTiers',
  z.strictObject({
    basis: loyaltyTierBasisSchema.describe('visits = paid visits, spend = what clients paid'),
    periodDays: z.number().int().describe('Counted over the last this many days'),
    tiers: z
      .array(
        z.strictObject({
          id: z.string(),
          name: z.string(),
          threshold: z.number().int().describe('Visits or hundredths of the currency'),
          discountPercent: z.number().int(),
          bonusTenths: z
            .number()
            .int()
            .optional()
            .describe('More bonuses for a visit, in tenths: 10 = ×1, 15 = ×1.5, 30 = ×3'),
        }),
      )
      .describe('Lowest threshold first; empty = no tiers'),
  }),
);
export type LoyaltyTiersResponse = z.infer<typeof loyaltyTiersSchema>;

export const loyaltyBonusRulesSchema = responseSchema(
  'LoyaltyBonusRules',
  z.strictObject({
    rules: z
      .array(
        z.strictObject({
          id: z.string(),
          name: z.string(),
          staff: z
            .array(z.strictObject({ id: z.string(), displayName: z.string() }))
            .describe('Empty = every specialist'),
          weekdays: z
            .array(z.number().int())
            .describe('ISO weekdays in the salon time zone, 1 = Monday; empty = every day'),
          multiplier: z.number().int(),
          extraPoints: z.number().int(),
          withinDays: z
            .number()
            .int()
            .nullable()
            .describe(
              'Only when the client’s previous paid visit was at most this many days before; null = any visit',
            ),
        }),
      )
      .describe(
        'A paid visit earns base × multiplier + extraPoints by the best matching rule (task 19)',
      ),
  }),
);
export type LoyaltyBonusRulesResponse = z.infer<typeof loyaltyBonusRulesSchema>;

export const loyaltyTierStatusSchema = responseSchema(
  'LoyaltyTierStatus',
  z
    .strictObject({
      basis: loyaltyTierBasisSchema,
      periodDays: z.number().int(),
      value: z.number().int().describe('Paid visits or what was paid (hundredths) in the period'),
      currency: z
        .string()
        .optional()
        .describe('basis spend: ISO 4217 of value, threshold and missing'),
      current: z
        .strictObject({
          name: z.string(),
          discountPercent: z.number().int(),
          bonusTenths: z.number().int().optional().describe('15 = ×1.5; 10 = no more than usual'),
        })
        .nullable()
        .describe('null = below the lowest tier'),
      next: z
        .strictObject({
          name: z.string(),
          threshold: z.number().int(),
          missing: z.number().int().describe('Visits or hundredths still needed'),
        })
        .nullable()
        .describe('null = the highest tier reached'),
    })
    .describe("The client's tier (task 10e)"),
);

export const loyaltyAccountSchema = responseSchema(
  'LoyaltyAccount',
  z.strictObject({
    customer: z.strictObject({ id: z.string(), name: z.string() }),
    mode: loyaltyModeSchema,
    balance: z.number().describe('Salon bonus balance in `currency`'),
    currency: bonusCurrencyField,
    lifetimeEarned: z.number(),
    transactions: z.array(loyaltyTransactionSchema).describe('Newest first, at most 100'),
    accounts: z
      .array(
        z.strictObject({
          currency: z.string(),
          balance: z.number(),
          lifetimeEarned: z.number(),
          transactions: z.array(loyaltyTransactionSchema).describe('Newest first, at most 100'),
        }),
      )
      .optional()
      .describe(
        'A balance per currency, never added up; the first one is also in the fields above. ' +
          'A currency without any bonuses yet is not here',
      ),
    coupons: z.array(loyaltyCouponSchema).describe('Newest first, at most 100'),
    tier: loyaltyTierStatusSchema.nullable().describe('null = the salon has no tiers'),
  }),
);
export type LoyaltyAccountResponse = z.infer<typeof loyaltyAccountSchema>;
