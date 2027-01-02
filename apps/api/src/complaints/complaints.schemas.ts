import { z } from 'zod';
import { responseSchema } from '../common/openapi';

export const REPORT_REASONS = [
  'no_consent',
  'not_own',
  'offensive',
  'false_content',
  'spam',
  'other',
] as const;

const words = z
  .string()
  .trim()
  .max(500)
  .optional()
  .transform((text) => text || undefined);
const why = { reason: z.enum(REPORT_REASONS), text: words };

/** N23, N97: what is complained about, why, and the person's own words. */
export const reportSchema = z.union([
  z.strictObject({ photoId: z.uuid(), ...why }),
  z.strictObject({ reviewId: z.uuid(), ...why }),
]);
export type ReportInput = z.infer<typeof reportSchema>;

/** The salon complains about reviews: its own photos it can take down itself. */
export const salonReportSchema = z.strictObject({ reviewId: z.uuid(), ...why });
export type SalonReportInput = z.infer<typeof salonReportSchema>;

/** `seen` is the version the administrator decided on. */
export const decisionSchema = z.discriminatedUnion('hide', [
  z.strictObject({ seen: z.iso.datetime(), hide: z.literal(false) }),
  z.strictObject({
    seen: z.iso.datetime(),
    hide: z.literal(true),
    reason: z.enum(REPORT_REASONS),
    note: words,
  }),
]);
export type DecisionInput = z.infer<typeof decisionSchema>;

export const caseListQuerySchema = z.strictObject({
  decided: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  before: z.iso.datetime().optional(),
});
export type CaseListQuery = z.infer<typeof caseListQuerySchema>;

export const answerSchema = z.strictObject({ text: z.string().trim().min(1).max(500) });

export const contentDecisionSchema = responseSchema(
  'ContentDecision',
  z.strictObject({
    kind: z.enum(['photo', 'review']),
    status: z
      .enum(['hidden', 'answered', 'closed', 'kept'])
      .describe('closed = stays hidden after the answer; kept = visible again'),
    salonName: z.string(),
    photoUrl: z.string().nullable(),
    text: z.string().nullable().describe('The words of the review'),
    reason: z.enum(REPORT_REASONS),
    note: z.string().nullable(),
    answerUntil: z.string(),
    canAnswer: z.boolean(),
    answer: z.string().nullable(),
  }),
);
export type ContentDecision = z.infer<typeof contentDecisionSchema>;
