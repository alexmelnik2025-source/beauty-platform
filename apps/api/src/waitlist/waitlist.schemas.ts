import { z } from 'zod';
import { LOCALES } from '../auth/auth.schemas';
import { localDateSchema } from '../scheduling/scheduling.schemas';
import { minutesOfDay } from './waitlist-rules';

const phoneSchema = z
  .string()
  .transform((value) => value.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^\+[1-9]\d{6,14}$/, 'use international format, e.g. +48123456789'));

/** The shortest time window a client may ask for. */
export const MIN_WINDOW_MINUTES = 30;
const windowTimeSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/, 'use HH:MM, e.g. 12:00');

/**
 * Owner 08.12.2026: "od – do" — only free times starting at or after `windowFrom` and ending by
 * `windowTo` (salon time zone) are offered. Both or neither; neither = the whole day.
 */
function checkWindow(
  value: { windowFrom?: string; windowTo?: string },
  ctx: z.RefinementCtx,
): void {
  const { windowFrom, windowTo } = value;
  if (windowFrom === undefined && windowTo === undefined) return;
  if (windowFrom === undefined || windowTo === undefined) {
    const path = windowFrom === undefined ? 'windowFrom' : 'windowTo';
    ctx.addIssue({ code: 'custom', path: [path], message: 'give both ends of the time window' });
    return;
  }
  if (minutesOfDay(windowTo) - minutesOfDay(windowFrom) < MIN_WINDOW_MINUTES) {
    ctx.addIssue({
      code: 'custom',
      path: ['windowTo'],
      message: `must be at least ${MIN_WINDOW_MINUTES} minutes after windowFrom`,
    });
  }
}

const windowFields = {
  windowFrom: windowTimeSchema
    .optional()
    .describe(
      'Owner 08.12.2026: free times from this hour (HH:MM, salon time zone); omit = all day',
    ),
  windowTo: windowTimeSchema
    .optional()
    .describe('Owner 08.12.2026: free times that end by this hour (HH:MM, up to 24:00)'),
};

/** Task 50: "tell me when a time becomes free" on the booking page. */
const joinWaitlistFields = z.object({
  serviceId: z.uuid(),
  /** Omit for "any specialist". */
  staffId: z.uuid().optional(),
  /** The day in the salon's time zone. */
  date: localDateSchema,
  name: z.string().trim().min(1).max(100),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email({ message: 'must be a valid email address' })),
  phone: phoneSchema.optional(),
  locale: z.enum(LOCALES).default('pl'),
  /** Like booking: the salon's terms must be accepted (they cover the waiting list too). */
  acceptTerms: z.literal(true, { message: 'the booking terms must be accepted' }),
  ...windowFields,
});
export const joinWaitlistSchema = joinWaitlistFields.superRefine(checkWindow);
export type JoinWaitlistInput = z.infer<typeof joinWaitlistSchema>;

/** Task 50c: the salon's list from a day on (default: today in the salon's time zone). */
export const salonWaitlistQuerySchema = z
  .object({
    from: localDateSchema.optional(),
  })
  .strict();
export type SalonWaitlistQuery = z.infer<typeof salonWaitlistQuerySchema>;

/**
 * Task 51: joining from the client app — the email is the signed-in client's own.
 * Owner 08.12.2026: no silent automatic booking — a freed time is held for the client to confirm
 * in the app (or from the email). `autoBook` (task Q8) is still accepted from older apps and
 * ignored.
 */
export const clientJoinWaitlistSchema = joinWaitlistFields
  .omit({ email: true })
  .extend({
    autoBook: z
      .boolean()
      .optional()
      .describe(
        'Deprecated (owner 08.12.2026): ignored — a freed time is held for you to confirm instead',
      ),
  })
  .strict()
  .superRefine(checkWindow);
export type ClientJoinWaitlistInput = z.infer<typeof clientJoinWaitlistSchema>;

/**
 * Task 164: taking the held time from the offer email; a phone when the list had none.
 * Owner 08.12.2026: the same body confirms it in the app (`POST /client/waitlist/:id/confirm`).
 */
export const acceptWaitlistOfferSchema = z
  .object({
    phone: phoneSchema.optional(),
  })
  .strict();
export type AcceptWaitlistOfferInput = z.infer<typeof acceptWaitlistOfferSchema>;
