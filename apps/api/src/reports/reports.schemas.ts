import { z } from 'zod';
import { localDateSchema } from '../scheduling/scheduling.schemas';
import { CSV_LOCALES } from './visits-csv';

/** Task 14: the period of a salon report, in the salon's own dates (at most 366 days). */
const period = {
  from: localDateSchema,
  to: localDateSchema,
};

const periodChecks = <T extends z.ZodType<{ from: string; to: string }>>(schema: T) =>
  schema
    .refine((q) => q.from <= q.to, { message: 'from must not be after to', path: ['to'] })
    .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < 366, {
      message: 'at most 366 days per report',
      path: ['to'],
    });

/** RP (08.12): the step of the report's `series` — by day (default) or by calendar month. */
export const reportQuerySchema = periodChecks(
  z.object({ ...period, granularity: z.enum(['day', 'month']).optional() }),
);

/** Task 30: the same period, and the language of the column names and statuses. */
export const visitsCsvQuerySchema = periodChecks(
  z.object({ ...period, locale: z.enum(CSV_LOCALES).default('pl') }),
);

export type ReportQuery = z.infer<typeof reportQuerySchema>;
export type VisitsCsvQuery = z.infer<typeof visitsCsvQuerySchema>;

/** Task 232: the day whose till is looked at. */
export const tillCloseQuerySchema = z.object({ date: localDateSchema });

/** Task 232: the cash counted in the till at the end of the day. */
const fiscalAmount = z.number().int().min(0).max(100_000_000);
export const closeTillSchema = z.object({
  fiscal: z
    .strictObject({
      totalGrosze: fiscalAmount,
      servicesGrosze: fiscalAmount.optional(),
      productsGrosze: fiscalAmount.optional(),
    })
    .refine(
      (f) =>
        (f.servicesGrosze === undefined && f.productsGrosze === undefined) ||
        (f.servicesGrosze !== undefined &&
          f.productsGrosze !== undefined &&
          f.servicesGrosze + f.productsGrosze === f.totalGrosze),
      'Enter both categories adding up to the daily total',
    )
    .optional(),
  date: localDateSchema,
  expectedClosedAt: z.iso
    .datetime({ precision: 3 })
    .nullish()
    .describe(
      'Last seen close.closedAt, or null if open. A mismatch returns 409 VERSION_CONFLICT. Omit for an unconditional count.',
    ),
  countedCashGrosze: z.number().int().min(0).max(100_000_000),
  note: z.string().max(500).nullish(),
  /** Task 554: "Sprawdzono z terminalem i kontem"; left out — not checked. */
  nonCashChecked: z.boolean().optional(),
});

export type TillCloseQuery = z.infer<typeof tillCloseQuerySchema>;
export type CloseTillInput = z.infer<typeof closeTillSchema>;

/** Task 236: cash put into ("in") or taken out of ("out") the till, with the reason. */
export const tillMovementSchema = z.object({
  date: localDateSchema,
  kind: z.enum(['in', 'out']),
  amountGrosze: z.number().int().min(1).max(100_000_000),
  note: z.string().trim().min(1).max(200),
});

export type TillMovementInput = z.infer<typeof tillMovementSchema>;

export const percentSchema = z
  .number()
  .min(0)
  .max(100)
  .refine((v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9, 'at most one decimal place');

export const ratePlanSchema = z.strictObject({
  wholeMonth: z.boolean(),
  steps: z
    .array(
      z.strictObject({
        fromGrosze: z.number().int().min(0).max(2147483647),
        percent: percentSchema,
      }),
    )
    .min(2)
    .refine(
      (steps) =>
        steps.every((step, i) =>
          i === 0
            ? step.fromGrosze === 0
            : step.fromGrosze > steps[i - 1]!.fromGrosze && step.percent > steps[i - 1]!.percent,
        ),
      'Start at zero and increase both revenue and percent',
    ),
});

/**
 * Task 373: the specialist's commission in percent, at most one decimal place (45 or 45.5);
 * null removes it. Owner's decision 08.12.2026: "productCommissionPercent" — the separate percent
 * of the products sold at their visits (0 = none). Either field may be left out (unchanged).
 */
export const staffCommissionSchema = z
  .object({
    commissionPercent: percentSchema.nullable().optional(),
    productCommissionPercent: percentSchema.optional(),
  })
  .refine(
    (v) => v.commissionPercent !== undefined || v.productCommissionPercent !== undefined,
    'commissionPercent or productCommissionPercent is required',
  );

export type StaffCommissionInput = z.infer<typeof staffCommissionSchema>;

export const rateChangeSchema = z.union([
  z.strictObject({ ratePlan: ratePlanSchema }),
  staffCommissionSchema.strict(),
]);
export type RateChange = StaffCommissionInput & { ratePlan?: z.infer<typeof ratePlanSchema> };

const fixedRule = z.strictObject({ commissionPercent: percentSchema });
const planRule = z.strictObject({ ratePlan: ratePlanSchema });
const productRule = z.strictObject({ productCommissionPercent: percentSchema });
const servicesBefore = z.union([
  z.strictObject({ commissionPercent: percentSchema.nullable() }),
  planRule,
]);
/** Far above any salon's team; keeps the one transaction short. */
export const MAX_SHARED_RULE_STAFF = 200;
const people = <T extends z.ZodType>(before: T) =>
  z
    .array(
      z.strictObject({
        staffId: z.uuid().transform((id) => id.toLowerCase()),
        before,
      }),
    )
    .min(1)
    .max(MAX_SHARED_RULE_STAFF)
    .refine(
      (staff) => new Set(staff.map((s) => s.staffId)).size === staff.length,
      'Name each specialist once',
    );

/**
 * One rule for several specialists: of services, or of products sold. `before` is the rule the
 * owner was shown for each of them, so that a newer one is never overwritten unseen.
 */
export const sharedRuleSchema = z.union([
  z.strictObject({ rule: z.union([fixedRule, planRule]), staff: people(servicesBefore) }),
  z.strictObject({ rule: productRule, staff: people(productRule) }),
]);
export type SharedRuleInput = z.infer<typeof sharedRuleSchema>;
export const dayMoneyQuery = tillCloseQuerySchema.extend({ withSteps: z.literal('1').optional() });
