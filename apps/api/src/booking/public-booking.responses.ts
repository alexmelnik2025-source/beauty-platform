import { promoSnapshot } from './promo.schemas';
import { brandColorField } from '../common/brand-color';
import { visitWishesSchema, wishQuestionsSchema } from './visit-wishes';
import { z } from 'zod';
import { appointmentStatusSchema } from '../common/enums.schemas';
import { responseSchema } from '../common/openapi';
import { clientAppSessionSchema } from '../client/person.responses';

export const holdSchema = responseSchema(
  'Hold',
  z
    .strictObject({
      holdId: z.string(),
      holdToken: z
        .string()
        .describe('Proves this browser made the hold; send it with the next steps'),
      expiresAt: z.string(),
      start: z.string(),
      end: z.string(),
      date: z.string(),
      time: z.string(),
      staffId: z.string(),
      staffName: z.string(),
      serviceName: z.string(),
      priceGrosze: z.number().int().describe('What the visit costs (after a happy-hour discount)'),
      listPriceGrosze: z
        .number()
        .int()
        .nullable()
        .describe("The service price before the salon's happy-hour discount; null = no discount"),
      happyHourPercent: z.number().int().nullable().describe('Task 16: the happy-hour discount'),
      changeableUntil: z
        .string()
        .describe('Once booked, the client can move or cancel the visit online until then'),
      currency: z.string().describe('ISO 4217; prices are in hundredths of it'),
    })
    .describe('A slot kept for the client for 10 minutes'),
);
export type HoldResponse = z.infer<typeof holdSchema>;

export const holdExtendedSchema = responseSchema(
  'HoldExtended',
  z.strictObject({
    expiresAt: z.string().describe('The new end of the hold; a code already sent works until then'),
    extensionsLeft: z.number().int().describe('How many more times this hold can be extended'),
  }),
);
export type HoldExtendedResponse = z.infer<typeof holdExtendedSchema>;

export const codeSentSchema = responseSchema(
  'CodeSent',
  z.strictObject({
    codeExpiresAt: z.string(),
    channel: z.enum(['email', 'sms']),
  }),
);
export type CodeSentResponse = z.infer<typeof codeSentSchema>;

export const publicAppointmentSchema = responseSchema(
  'PublicAppointment',
  z
    .strictObject({
      id: z.string(),
      status: appointmentStatusSchema,
      promoCode: promoSnapshot.optional(),
      discountGrosze: z
        .number()
        .int()
        .describe('All discounts of the visit together: what they take off service.priceGrosze'),
      start: z.string(),
      end: z.string(),
      date: z.string().describe('Location-local date, YYYY-MM-DD'),
      time: z.string().describe('Location-local time, HH:MM'),
      timezone: z.string(),
      currency: z.string().describe('ISO 4217; prices are in hundredths of it'),
      service: z.strictObject({
        id: z.string(),
        name: z.string(),
        durationMinutes: z.number().int(),
        priceGrosze: z.number().int(),
      }),
      plusTax: z
        .literal(true)
        .optional()
        .describe(
          'Of an upcoming visit in the USA: sales tax will be added on top of the price when paying ("plus tax")',
        ),
      staff: z.strictObject({ id: z.string(), displayName: z.string() }),
      salon: z.strictObject({
        name: z.string(),
        slug: z.string(),
        addressLine: z.string(),
        city: z.string(),
        postalCode: z.string(),
        state: z.string().nullable().describe('"TX" in the USA, null elsewhere'),
        phone: z.string().nullable(),
        brandColor: brandColorField,
      }),
      changeableUntil: z.string().describe('Until when the client can still move or cancel online'),
      canChange: z.boolean(),
      awaitingApproval: z
        .boolean()
        .describe(
          'Task 161b: the time is kept, but the salon has yet to accept the visit (cancellation guard)',
        ),
      wishes: visitWishesSchema,
      wishQuestions: wishQuestionsSchema,
      canChangeWishes: z
        .boolean()
        .describe('The wishes can still be changed (confirmed visit that has not started)'),
    })
    .describe('An appointment as the client sees it'),
);
export type PublicAppointmentResponse = z.infer<typeof publicAppointmentSchema>;

export const bookingConfirmedSchema = responseSchema(
  'BookingConfirmed',
  z.strictObject({
    appointment: publicAppointmentSchema,
    manageToken: z.string().describe('For the "manage my appointment" link (also sent by email)'),
    signedIn: z.boolean().describe('True when the client was also signed in to "My visits"'),
    accountCreated: z
      .boolean()
      .describe(
        'True when that sign-in made the account ("Masz teraz konto"); false for an email that already had one, or without a sign-in',
      ),
    session: clientAppSessionSchema
      .optional()
      .describe(
        'The client app only (signIn with clientType "mobile") and only after a code sent by email: the same session as from /v1/client/auth/verify. Given once: a repeated request with the same Idempotency-Key gets the booking without it, then sign in with a code as usual',
      ),
    products: z
      .array(
        z.discriminatedUnion('status', [
          z.strictObject({
            productId: z.string(),
            quantity: z.number().int(),
            status: z.literal('reserved'),
            reservationId: z.string(),
            name: z.string().describe('The product name at the time of booking'),
            unitPriceGrosze: z
              .number()
              .int()
              .describe('Price of one at the time of booking, in hundredths of the salon currency'),
          }),
          z.strictObject({
            productId: z.string(),
            quantity: z.number().int(),
            status: z.literal('out_of_stock'),
            left: z.number().int().describe('Pieces still free to put aside (0 = none)'),
          }),
          z.strictObject({
            productId: z.string(),
            quantity: z.number().int(),
            status: z
              .literal('not_available')
              .describe('Not a product of this salon, no longer sold or not shown to clients'),
          }),
        ]),
      )
      .optional()
      .describe(
        '"Dodaj produkt do wizyty": what happened to each product sent in `products`, in the same order; left out when none were sent. The booking succeeds even when some could not be put aside',
      ),
  }),
);
export type BookingConfirmedResponse = z.infer<typeof bookingConfirmedSchema>;
