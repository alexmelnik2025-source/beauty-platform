import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import { daysBetween } from '../scheduling/time';
import { localDateSchema } from '../scheduling/scheduling.schemas';

/** What only the screen knows; holds, codes and bookings are counted by the server itself. */
export const CLIENT_STEPS = [
  'salon_opened',
  'started',
  'times_shown',
  'no_times',
  'details_opened',
] as const;

export const bookingEventSchema = z.strictObject({
  attemptId: z
    .uuid()
    .describe(
      'A random UUID made for this one attempt to book: never a device, client or visit id',
    ),
  step: z.enum(CLIENT_STEPS),
  source: z.enum(['app', 'web']),
  returning: z
    .boolean()
    .optional()
    .describe('The client is known to have been to this salon; omit when not known'),
});
export type BookingEventInput = z.infer<typeof bookingEventSchema>;

export const funnelQuerySchema = z
  .object({
    from: localDateSchema,
    to: localDateSchema,
    by: z.enum(['total', 'salon', 'day']).default('total'),
    salon: z.string().trim().min(1).max(100).optional(),
  })
  .refine((q) => q.from <= q.to && daysBetween(q.from, q.to) < 366, {
    path: ['to'],
    message: 'from ≤ to, at most 366 days',
  });
export type FunnelQuery = z.infer<typeof funnelQuerySchema>;

const count = z.number().int();
export const funnelSchema = responseSchema(
  'BookingFunnel',
  z.strictObject({
    from: z.string(),
    to: z.string(),
    items: z.array(
      z.strictObject({
        salon: z.strictObject({ slug: z.string(), name: z.string() }).nullable(),
        day: z.string().nullable().describe('The salon’s local day of the first step'),
        source: z.enum(['app', 'web']),
        audience: z.enum(['new', 'returning', 'unknown']),
        salonOpened: count,
        started: count,
        timesShown: count,
        noTimes: count.describe('Attempts that met "no free times" at least once'),
        timeChosen: count,
        detailsOpened: count,
        codeSent: count.describe('Clients already signed in need no code'),
        codeRight: count,
        booked: count,
        came: count.describe(
          'Visits booked online on these days that took place so far: from the visits themselves, not from steps',
        ),
        timeLost: count.describe('How many times the chosen time was already taken'),
        holdExpired: count.describe('How many held times ran out'),
        averageBookingSeconds: count.nullable().describe('From the first step to booked'),
      }),
    ),
  }),
);
export type FunnelResponse = z.infer<typeof funnelSchema>;
