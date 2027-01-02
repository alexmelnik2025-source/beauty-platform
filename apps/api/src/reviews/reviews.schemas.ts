import { z } from 'zod';
import { queryInt } from '../common/query.schemas';
import { CSV_LOCALES } from '../reports/visits-csv';

/** Task 165b: the salon's review settings. */
export const updateReviewSettingsSchema = z
  .object({
    version: z.number().int().min(0).describe('0 before the first save, then the returned version'),
    enabled: z.boolean().describe('Clients may review visits that took place; reviews are public'),
    requestHours: z
      .number()
      .int()
      .min(1)
      .max(72)
      .describe('The client is asked for a review this many hours after the visit ends'),
  })
  .strict();
export type UpdateReviewSettingsInput = z.infer<typeof updateReviewSettingsSchema>;

/** The client's review of one visit. */
export const writeReviewSchema = z
  .object({
    rating: z.number().int().min(1).max(5).describe('1–5 stars for the specialist'),
    text: z
      .string()
      .trim()
      .max(1000)
      .transform((value) => (value === '' ? null : value))
      .nullable()
      .optional()
      .describe('Optional words; an empty text removes them'),
    private: z
      .boolean()
      .optional()
      .describe(
        '«Napisz tylko do salonu» (true) or «Udostępnij wszystkim» (false): a private review is seen only by the salon’s owner and managers — not on the salon page, not in the public stars, not by staff or reception. Left out: unchanged (false for a new review)',
      ),
  })
  .strict();
export type WriteReviewInput = z.infer<typeof writeReviewSchema>;

export const removeReplyQuerySchema = z.object({
  expectedRepliedAt: z.iso.datetime().optional(),
  expectedUpdatedAt: z.iso.datetime().optional(),
});
export type RemoveReplyQuery = z.infer<typeof removeReplyQuerySchema>;

/** Task 211: the salon's public answer under a review. */
export const replyReviewSchema = z
  .object({
    expectedRepliedAt: z.iso
      .datetime()
      .nullable()
      .optional()
      .describe('Last seen repliedAt, null for the first answer'),
    expectedUpdatedAt: z.iso
      .datetime()
      .optional()
      .describe('Last seen updatedAt of the client review'),
    text: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .describe('Shown under the review on the salon page and to the client'),
  })
  .strict();
export type ReplyReviewInput = z.infer<typeof replyReviewSchema>;

export const listReviewsQuerySchema = z.object({
  staffId: z.uuid().optional().describe('Only reviews of this specialist'),
  before: z
    .string()
    .uuid()
    .optional()
    .describe('Next page: the id of the last review already shown'),
  rating: queryInt(1, 5).optional().describe('Task 380: only reviews with this many stars'),
});
export type ListReviewsQuery = z.infer<typeof listReviewsQuerySchema>;

/** The cabinet's list: also "Bez odpowiedzi" (task 382). */
export const salonReviewsQuerySchema = listReviewsQuerySchema.extend({
  unanswered: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional()
    .describe('Task 382: only reviews the salon has not answered yet'),
  serviceId: z.uuid().optional().describe('Task 420: only reviews of visits for this service'),
});
export type SalonReviewsQuery = z.infer<typeof salonReviewsQuerySchema>;

/** Task 385: "Pobierz CSV" of the reviews — the same filters, without paging. */
export const exportReviewsQuerySchema = salonReviewsQuerySchema
  .omit({ before: true })
  .extend({ lang: z.enum(CSV_LOCALES).default('pl') });
export type ExportReviewsQuery = z.infer<typeof exportReviewsQuerySchema>;
