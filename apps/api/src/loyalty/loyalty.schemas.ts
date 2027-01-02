import { checkoutSchema } from '../booking/checkout';
import { z } from 'zod';
import { CURRENCIES } from '../common/currency';
import type { LoyaltyMode, LoyaltyRewardKind, LoyaltyTierBasis } from '../generated/prisma/client';
import { paymentMethodSchema } from '../common/enums.schemas';

export const loyaltyModeSchema = z.enum(['stamps', 'points'] satisfies LoyaltyMode[]);
export const loyaltyTierBasisSchema = z.enum(['visits', 'spend'] satisfies LoyaltyTierBasis[]);

export const loyaltyRewardKindSchema = z.enum([
  'discount_percent',
  'free_service',
] satisfies LoyaltyRewardKind[]);

/** Upper bounds only protect against typos; the numbers themselves are the salon's choice. */
const amount = z.number().int().min(0).max(100_000);

export const updateLoyaltyProgramSchema = z.object({
  /** 0 = the program was never saved (GET returns version 0 with the defaults). */
  version: z.number().int().min(0),
  enabled: z.boolean(),
  cashbackPercent: z.number().int().min(0).max(50).optional(),
  validityMonths: z.number().int().min(1).max(1200).nullable().optional(),
  spendPercent: z.number().int().min(0).max(100).optional(),
  minimumBalanceGrosze: z.number().int().min(0).max(10_000_000).optional(),
  spendServices: z.boolean().optional(),
  spendProducts: z.boolean().optional(),
  spendServiceIds: z.array(z.uuid()).max(1000).optional(),
  spendProductIds: z.array(z.uuid()).max(1000).optional(),
  mode: loyaltyModeSchema.optional(),
  stampsPerVisit: z.number().int().min(0).max(100).optional(),
  pointsPerUnit: amount.optional(),
  spendUnitGrosze: z.number().int().min(1).max(10_000_000).optional(),
  minSpendGrosze: z.number().int().min(0).max(10_000_000).optional(),
  pointsValidityDays: z.number().int().min(1).max(3650).nullable().optional(),
  maxDiscountPercent: z.number().int().min(0).max(100).optional(),
  allowStacking: z.boolean().optional(),
  marketplaceEnabled: z.boolean().optional(),
});

export const replaceEarnRulesSchema = z.object({
  rules: z
    .array(z.object({ serviceId: z.uuid(), points: z.number().int().min(0).max(50) }))
    .max(500)
    .refine((rules) => new Set(rules.map((r) => r.serviceId)).size === rules.length, {
      message: 'Each service may appear only once',
    }),
});

export const listLoyaltyTransactionsSchema = z.object({
  customerId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** all = of every currency; an app that does not say it reads only the company's first one. */
  currencies: z.literal('all').optional(),
});

const rewardFields = z.object({
  name: z.string().trim().min(1).max(80),
  kind: loyaltyRewardKindSchema,
  /** discount_percent only. */
  discountPercent: z.number().int().min(1).max(100).nullable().default(null),
  /** free_service only: a service of the salon. */
  freeServiceId: z.uuid().nullable().default(null),
  /** Stamps or points the reward costs. */
  cost: z.number().int().min(1).max(100_000),
  /** The coupon works only for these services; empty = any service. */
  serviceIds: z
    .array(z.uuid())
    .max(200)
    .default([])
    .refine((ids) => new Set(ids).size === ids.length, {
      message: 'Each service may appear only once',
    }),
  /** Days the coupon is valid after it was taken; null = no limit. */
  couponValidityDays: z.number().int().min(1).max(3650).nullable().default(null),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
});

/** The kind decides which field is filled: a discount has a percent, a free service a service. */
function kindMatchesFields(
  reward: { kind: LoyaltyRewardKind; discountPercent: number | null; freeServiceId: string | null },
  ctx: z.RefinementCtx,
): void {
  if (reward.kind === 'discount_percent') {
    if (reward.discountPercent === null) {
      ctx.addIssue({ code: 'custom', path: ['discountPercent'], message: 'Required' });
    }
    if (reward.freeServiceId !== null) {
      ctx.addIssue({ code: 'custom', path: ['freeServiceId'], message: 'Only for free_service' });
    }
  } else {
    if (reward.freeServiceId === null) {
      ctx.addIssue({ code: 'custom', path: ['freeServiceId'], message: 'Required' });
    }
    if (reward.discountPercent !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['discountPercent'],
        message: 'Only for discount_percent',
      });
    }
  }
}

export const createLoyaltyRewardSchema = rewardFields.superRefine(kindMatchesFields);

export const updateLoyaltyRewardSchema = rewardFields
  .extend({ version: z.number().int().min(1) })
  .superRefine(kindMatchesFields);

export const listLoyaltyRewardsSchema = z.object({
  /** "true" also lists removed rewards (their coupons may still be in use). */
  includeArchived: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

/** The client's account to work with; without it, the one in `currency` of LoyaltyAccount. */
const accountCurrency = z.enum(CURRENCIES).optional();

export const redeemLoyaltyRewardSchema = z.object({
  rewardId: z.uuid(),
  currency: accountCurrency,
});

export const adjustLoyaltyBalanceSchema = z.object({
  /** + adds, − takes away. The balance may not go below zero. */
  points: z
    .number()
    .multipleOf(0.01)
    .min(-100_000)
    .max(100_000)
    .refine((n) => n !== 0, { message: 'Must not be 0' }),
  /** Why: shown in the history. */
  reason: z.string().trim().min(3).max(500),
  currency: accountCurrency,
});

export const cancelLoyaltyCouponSchema = z.object({ version: z.number().int().min(1) });

/** What the staff wants to remember about a payment; an empty text removes it. */
const paymentNote = z
  .string()
  .trim()
  .max(300)
  .nullable()
  .transform((text) => text || null);
export const setPaymentNoteSchema = z.strictObject({ paymentNote });
export type SetPaymentNoteInput = z.infer<typeof setPaymentNoteSchema>;

export const setPaidSchema = z
  .object({
    version: z.number().int().min(1),
    paid: z.boolean(),
    reason: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe('Required to refund a visit of a previous salon month'),
    checkout: checkoutSchema.optional(),
    bonusGrosze: z.number().int().positive().max(2147483647).optional(),
    /**
     * Task 227: how the client paid (optional). On a visit that is already paid, sending
     * paid=true with another method only changes the method; null clears it.
     */
    method: paymentMethodSchema.nullable().optional(),
    paymentNote: paymentNote.optional(),
    dueGrosze: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        'Without `checkout`: what the screen said is left to pay — services and products after discounts, minus vouchers and bonuses, plus the sales tax in the USA; no tip. Another sum on the server → 409 VERSION_CONFLICT, left out while the bill has sales tax → 409 SALES_TAX_ADDED, and nothing is saved. 0 when gift vouchers have paid more than the bill: the rest goes back to them. Ignored on a visit already paid',
      ),
  })
  .refine((v) => v.dueGrosze === undefined || (v.paid && !v.checkout), {
    path: ['dueGrosze'],
    message: 'Only for a new payment without checkout',
  })
  .refine((v) => !v.checkout || (v.paid && v.method === undefined && !v.bonusGrosze), {
    path: ['checkout'],
    message: 'Use only checkout for a new payment',
  })
  .refine((v) => v.paid || v.bonusGrosze === undefined, {
    path: ['bonusGrosze'],
    message: 'Only for a paid visit',
  })
  .refine((v) => v.paid || v.paymentNote === undefined, {
    path: ['paymentNote'],
    message: 'Only for a paid visit',
  })
  .refine((v) => v.paid || v.method === undefined || v.method === null, {
    message: 'method is only for a paid visit',
    path: ['method'],
  });

/** Task 229: the tip the client left on a visit that took place (0 = none). */
export const setTipSchema = z.object({
  version: z.number().int().min(1),
  tipGrosze: z.number().int().min(0).max(10_000_000),
});

/** Task 10d: a coupon on a visit, picked from the list (couponId) or typed from the client's screen (code). */
export const applyVisitCouponSchema = z
  .object({
    version: z.number().int().min(1),
    couponId: z.uuid().optional(),
    code: z.string().trim().min(4).max(20).optional(),
  })
  .refine((v) => (v.couponId === undefined) !== (v.code === undefined), {
    message: 'Send either couponId or code',
    path: ['couponId'],
  });

export const removeVisitCouponSchema = z.object({ version: z.number().int().min(1) });

export type ApplyVisitCouponInput = z.infer<typeof applyVisitCouponSchema>;
export type RemoveVisitCouponInput = z.infer<typeof removeVisitCouponSchema>;
/** Task 10e: the salon's tiers, replaced as a whole (an empty list switches tiers off). */
export const replaceLoyaltyTiersSchema = z.object({
  basis: loyaltyTierBasisSchema,
  periodDays: z.number().int().min(30).max(1095),
  tiers: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(40),
        /** Visits, or hundredths of the currency (by basis); 0 = every client. */
        threshold: z.number().int().min(0).max(100_000_000),
        discountPercent: z.number().int().min(0).max(100),
        /** More bonuses in this tier, in tenths: 10 = ×1 … 30 = ×3. Left out (an older app): kept. */
        bonusTenths: z.number().int().min(10).max(30).optional(),
      }),
    )
    .max(8)
    .refine((tiers) => new Set(tiers.map((t) => t.threshold)).size === tiers.length, {
      message: 'Two tiers cannot have the same threshold',
    }),
});
export type ReplaceLoyaltyTiersInput = z.infer<typeof replaceLoyaltyTiersSchema>;

/** Task 19: extra stamps or points at chosen specialists and/or weekdays, replaced as a whole. */
export const replaceLoyaltyBonusRulesSchema = z.object({
  rules: z
    .array(
      z
        .object({
          name: z.string().trim().min(1).max(60),
          /** Empty = every specialist. */
          staffIds: z
            .array(z.uuid())
            .max(100)
            .default([])
            .refine((ids) => new Set(ids).size === ids.length, {
              message: 'Each specialist may appear only once',
            }),
          /** ISO weekdays, 1 = Monday … 7 = Sunday; empty = every day. */
          weekdays: z
            .array(z.number().int().min(1).max(7))
            .max(7)
            .default([])
            .refine((days) => new Set(days).size === days.length, {
              message: 'Each day may appear only once',
            }),
          /** The visit's stamps or points are multiplied by this (1 = no change). */
          multiplier: z.number().int().min(1).max(10).default(1),
          /** Added on top. */
          extraPoints: z.number().int().min(0).max(100_000).default(0),
          /** Only when the previous paid visit was at most this many days before; null = any visit. */
          withinDays: z.number().int().min(1).max(365).nullable().default(null),
        })
        .refine((r) => r.multiplier > 1 || r.extraPoints > 0, {
          message: 'A rule must give something extra: multiplier above 1 or extra points',
          path: ['multiplier'],
        }),
    )
    .max(20),
});
export type ReplaceLoyaltyBonusRulesInput = z.infer<typeof replaceLoyaltyBonusRulesSchema>;

export type UpdateLoyaltyProgramInput = z.infer<typeof updateLoyaltyProgramSchema>;
export type ReplaceEarnRulesInput = z.infer<typeof replaceEarnRulesSchema>;
export type ListLoyaltyTransactionsQuery = z.infer<typeof listLoyaltyTransactionsSchema>;
export type SetPaidInput = z.infer<typeof setPaidSchema>;
export type SetTipInput = z.infer<typeof setTipSchema>;
export type CreateLoyaltyRewardInput = z.infer<typeof createLoyaltyRewardSchema>;
export type UpdateLoyaltyRewardInput = z.infer<typeof updateLoyaltyRewardSchema>;
export type ListLoyaltyRewardsQuery = z.infer<typeof listLoyaltyRewardsSchema>;
export type RedeemLoyaltyRewardInput = z.infer<typeof redeemLoyaltyRewardSchema>;
export type AdjustLoyaltyBalanceInput = z.infer<typeof adjustLoyaltyBalanceSchema>;
export type CancelLoyaltyCouponInput = z.infer<typeof cancelLoyaltyCouponSchema>;
