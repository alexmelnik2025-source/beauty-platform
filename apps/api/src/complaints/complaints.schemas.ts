import { z } from 'zod';

export const REPORT_REASONS = [
  'no_consent',
  'not_own',
  'offensive',
  'false_content',
  'spam',
  'other',
] as const;

/** N23: what is complained about, why, and the person's own words. */
export const reportSchema = z.strictObject({
  photoId: z.uuid(),
  reason: z.enum(REPORT_REASONS),
  text: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((text) => text || undefined),
});
export type ReportInput = z.infer<typeof reportSchema>;
