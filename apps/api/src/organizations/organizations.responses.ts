import { menuItemSchema } from './location-drinks';
import { clientShopFlag } from '../booking/products.schemas';
import { brandColorField } from '../common/brand-color';
import { offeredDrinkSchema } from '../booking/visit-wishes';
import { z } from 'zod';
import { languageSchema, localeSchema, membershipRoleSchema } from '../common/enums.schemas';
import { SETTLEMENT_MODES } from '../reports/settlement-mode';
import { responseSchema } from '../common/openapi';

export const organizationSchema = responseSchema(
  'Organization',
  z.strictObject({
    id: z.string(),
    name: z.string(),
    nip: z
      .string()
      .nullable()
      .describe(
        'Tax number of the country of registration: NIP, VAT number or EIN; null without access to settings',
      ),
    address: z.string().nullable().describe('Registered address; null without access to settings'),
    registryNumber: z
      .string()
      .nullable()
      .describe('Company register number (KRS in Poland); null without one'),
    country: z.string(),
    role: membershipRoleSchema.describe('Your role in this organization'),
    createdAt: z.string(),
  }),
);
export type OrganizationResponse = z.infer<typeof organizationSchema>;

export const organizationListSchema = responseSchema(
  'OrganizationList',
  z.array(organizationSchema),
);

export const locationCountriesSchema = responseSchema(
  'LocationCountries',
  z.array(
    z.strictObject({
      country: z.string(),
      name: z.string(),
      timezone: z.string(),
      currency: z.string(),
      postalCodePattern: z.string(),
    }),
  ),
);

export const locationSchema = responseSchema(
  'Location',
  z.strictObject({
    controlledAccounting: z
      .boolean()
      .optional()
      .describe('For older apps: true when settlementMode is "reminder" or "required"'),
    settlementMode: z
      .enum(SETTLEMENT_MODES)
      .optional()
      .describe(
        'Who settles the day: "managers" — specialists are never asked; "reminder" — a window that can be closed; "required" — a window that cannot',
      ),
    countCash: z
      .boolean()
      .optional()
      .describe('Management counts the till and enters the fiscal report once the day is settled'),
    id: z.string(),
    organizationId: z.string(),
    name: z.string(),
    slug: z.string().describe('Public booking link: /b/<slug>'),
    timezone: z.string(),
    country: z.string(),
    currency: z.string().describe('ISO 4217; prices are in hundredths of it'),
    addressLine: z.string(),
    city: z.string(),
    postalCode: z.string(),
    state: z.string().nullable().describe('"TX" in the USA, null elsewhere'),
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    defaultLocale: localeSchema,
    slotStepMinutes: z.number().int(),
    minLeadMinutes: z.number().int(),
    bookingHorizonDays: z.number().int(),
    handyTimesFirst: z
      .boolean()
      .optional()
      .describe('Free times that leave no gap too short for a visit are shown first'),
    clientCancelDeadlineMinutes: z.number().int(),
    reminderDaysBefore: z
      .number()
      .int()
      .optional()
      .describe('Days before the visit for the first reminder; 0 = off'),
    reminderHoursBefore: z
      .number()
      .int()
      .describe('The reminder email goes this many hours before the visit; 0 = none'),
    waitlistHoldMinutes: z
      .number()
      .int()
      .describe(
        'Task 164: a freed time is held this many minutes for the first client on the waiting ' +
          'list to confirm, then the next (new salons: 30); 0 = everyone waiting gets one email ' +
          'with the free times, except signed-in clients and clients with a time window, whose ' +
          'time is still held 30 minutes (owner 08.12.2026)',
      ),
    rebookReminderDays: z
      .number()
      .int()
      .describe(
        'Task 165c: "time for your next visit" email this many days after the last visit; 0 = off',
      ),
    rebookReminderText: z
      .string()
      .nullable()
      .describe('Task 165c: the salon’s own words for that email; null = the platform’s text'),
    birthdayEnabled: z.boolean().optional(),
    birthdayDiscountPercent: z.number().int().optional(),
    birthdayValidityDays: z.number().int().optional(),
    birthdaySendDaysBefore: z
      .number()
      .int()
      .nullable()
      .optional()
      .describe(
        'The birthday gift goes 7 days before the birthday or on it (0); null = never chosen (sent on the birthday)',
      ),
    winbackEnabled: z.boolean().optional(),
    winbackDays: z.number().int().optional(),
    winbackText: z.string().nullable().optional(),
    comebackEnabled: z
      .boolean()
      .optional()
      .describe('N13: the message after the client’s usual break, with three free times'),
    comebackHabit: z.boolean().optional(),
    comebackDays: z
      .number()
      .int()
      .optional()
      .describe('Days for clients with fewer than three visits; 0 = they are not written to'),
    marketingFromHour: z.number().int().optional(),
    marketingToHour: z.number().int().optional(),
    marketingRules: z
      .boolean()
      .optional()
      .describe('Read only: at most one advertising message in 30 days, within the hours'),
    onlineBookingEnabled: z.boolean(),
    marketVerified: z.boolean().optional(),
    clientShop: clientShopFlag,
    shopFulfillment: z
      .array(z.enum(['pickup_at_salon', 'shipping']))
      .describe(
        'Task Q3: how a client gets a product bought from the salon; pickup and optional courier delivery',
      ),
    shippingPriceGrosze: z.number().int().optional(),
    freeShippingFromGrosze: z.number().int().nullable().optional(),
    shippingNote: z.string().nullable().optional(),
    shopLowStockAt: z.number().int().nullable().optional(),
    shopPaused: z.boolean().optional(),
    shopReservationDays: z
      .number()
      .int()
      .describe(
        'Task Q3: a product put aside for a visit waits this many days after it, then the reservation expires',
      ),
    askMood: z.boolean().describe('Task 80: ask how the client wants to spend the visit'),
    drinkMenu: z.array(menuItemSchema).optional(),
    askDrink: z.boolean().describe('Task 80: offer a drink (only the drinks listed)'),
    drinks: z.array(offeredDrinkSchema),
    askNote: z.boolean().describe('Task 80: ask for a short note for the specialist'),
    languages: z
      .array(languageSchema)
      .describe('Languages the salon speaks with clients, in the salon’s order'),
    brandColor: brandColorField,
    description: z.string().nullable(),
    bookingTerms: z
      .string()
      .nullable()
      .describe('The salon’s own booking terms (regulamin), Markdown; null = the base text'),
    privacyPolicy: z
      .string()
      .nullable()
      .describe('The salon’s own privacy policy, Markdown; null = the base text'),
    legalReady: z
      .boolean()
      .optional()
      .describe(
        'Single location only: clients have both texts to read — the salon’s own, or the base ones with complete company details',
      ),
    version: z.number().int().describe('Send it back when updating (optimistic locking)'),
    createdAt: z.string(),
    updatedAt: z.string(),
  }),
);
export type LocationResponse = z.infer<typeof locationSchema>;

export const locationListSchema = responseSchema('LocationList', z.array(locationSchema));

export const legalTemplatesSchema = responseSchema(
  'LegalTemplates',
  z
    .strictObject({
      bookingTerms: z.string().describe('Booking terms (regulamin), Markdown'),
      privacyPolicy: z.string().describe('Privacy policy, Markdown'),
      missing: z
        .array(z.string())
        .describe('Company or contact details still needed for a complete text, like {NIP}'),
    })
    .describe(
      'Base Polish texts with the salon’s own details filled in; clients read them while the salon has no text of its own',
    ),
);
export type LegalTemplatesResponse = z.infer<typeof legalTemplatesSchema>;
