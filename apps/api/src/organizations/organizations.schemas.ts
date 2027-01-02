import { US_STATES } from '../common/usa';
import { menuInput } from './location-drinks';
import { offeredDrinkSchema } from '../booking/visit-wishes';
import { z } from 'zod';
import { LOCALES } from '../auth/auth.schemas';
import { SETTLEMENT_MODES } from '../reports/settlement-mode';
import { CURRENCIES } from '../common/currency';
import { LANGUAGES } from '../common/enums.schemas';

const country = z.string().regex(/^[A-Z]{2}$/);
const TIMEZONES = new Set(Intl.supportedValuesOf('timeZone'));

/** A list of spoken languages; repeats are dropped, the order is kept. */
export const languagesSchema = z
  .array(z.enum(LANGUAGES))
  .max(20)
  .transform((list) => [...new Set(list)]);

export const createOrganizationSchema = z.object({
  country: country.optional(),
  name: z.string().trim().min(1).max(120),
  /**
   * The tax number of the country the company is registered in: NIP in Poland, VAT number in the
   * EU, EIN in the USA. Checked by that country in the service.
   */
  nip: z.string().max(40).optional(),
  /** Registered address of the company, for the base legal texts. */
  address: z.string().trim().min(1).max(200).optional(),
  /** KRS in Poland, a free register number in other countries; empty = none. */
  registryNumber: z.string().max(100).optional(),
});

export const updateOrganizationSchema = createOrganizationSchema.partial();

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$/, 'use 3–60 latin letters, digits and dashes');

/** A legal text written by the salon (Markdown). Long enough for a full regulamin. */
const legalText = z
  .string()
  .trim()
  .max(50_000)
  .transform((value) => (value === '' ? null : value))
  .nullable();

/** The brand colours a salon can choose; "#111111" is the same as none and is kept as null. */
export const BRAND_COLORS = [
  '#111111',
  '#A72B61',
  '#761F35',
  '#52674A',
  '#086965',
  '#7352A3',
  '#BBDFF9',
  '#F8E492',
  '#DFD2BA',
] as const;

/** The reminder times a salon can choose (task 22). */
export const REMINDER_HOURS = [0, 2, 3, 6, 12, 24, 48] as const;
/** Task 164: minutes a freed time is held for the first client on the waiting list; 0 = off. */
export const WAITLIST_HOLD_MINUTES = [0, 10, 15, 30, 60] as const;

const locationFields = {
  country,
  name: z.string().trim().min(1).max(100),
  slug,
  timezone: z.string().refine((value) => TIMEZONES.has(value), 'unknown time zone'),
  /** Prices of the location's services are in hundredths of this currency. */
  currency: z.enum(CURRENCIES),
  addressLine: z.string().trim().min(1).max(200),
  city: z.string().trim().min(1).max(100),
  postalCode: z.string().trim().min(3).max(12),
  /** Only for a salon in the USA, where it is required. */
  state: z.enum(US_STATES).nullable(),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  phone: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{6,14}$/, 'use international format, e.g. +48123456789')
    .nullable(),
  email: z.string().trim().toLowerCase().pipe(z.email()).nullable(),
  defaultLocale: z.enum(LOCALES),
  slotStepMinutes: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(30)]),
  minLeadMinutes: z
    .number()
    .int()
    .min(0)
    .max(7 * 24 * 60),
  bookingHorizonDays: z.number().int().min(1).max(365),
  clientCancelDeadlineMinutes: z
    .number()
    .int()
    .min(0)
    .max(7 * 24 * 60),
  /** Hours before the visit the client gets a reminder email; 0 = none (task 22). */
  reminderDaysBefore: z.number().int().min(0).max(30),
  reminderHoursBefore: z.union(REMINDER_HOURS.map((h) => z.literal(h))),
  waitlistHoldMinutes: z.union(WAITLIST_HOLD_MINUTES.map((m) => z.literal(m))),
  /** Task 165c: "time for your next visit" this many days after the last visit; 0 = off. */
  rebookReminderDays: z
    .number()
    .int()
    .min(0)
    .max(365)
    .refine((days) => days === 0 || days >= 7, 'at least 7 days, or 0 to switch it off'),
  /** Task 165c: the salon's own words for that email; an empty text = the platform's text. */
  rebookReminderText: z
    .string()
    .trim()
    .max(500)
    .transform((value) => (value === '' ? null : value))
    .nullable(),
  birthdayEnabled: z.boolean(),
  birthdayDiscountPercent: z.number().int().min(1).max(100),
  birthdayValidityDays: z.number().int().min(1).max(365),
  /** When the birthday gift goes: 7 days before the birthday, or on it (0). */
  birthdaySendDaysBefore: z.union([z.literal(0), z.literal(7)]),
  winbackEnabled: z.boolean(),
  winbackDays: z.number().int().min(1).max(365),
  winbackText: z
    .string()
    .trim()
    .max(500)
    .transform((value) => value || null)
    .nullable(),
  /** N13 "Pora wrócić": after the client's usual break, or `comebackDays` without a rhythm. */
  comebackEnabled: z.boolean(),
  comebackHabit: z.boolean(),
  comebackDays: z
    .number()
    .int()
    .min(0)
    .max(365)
    .refine((days) => days === 0 || days >= 7, 'at least 7 days, or 0 to switch it off'),
  /** The salon's hours for advertising messages: from < to. */
  marketingFromHour: z.number().int().min(0).max(23),
  marketingToHour: z.number().int().min(1).max(24),
  onlineBookingEnabled: z.boolean(),
  shopFulfillment: z
    .array(z.enum(['pickup_at_salon', 'shipping']))
    .min(1)
    .max(2)
    .refine((v) => v.includes('pickup_at_salon') && new Set(v).size === v.length),
  shippingPriceGrosze: z.number().int().min(0).max(10000000),
  freeShippingFromGrosze: z.number().int().min(0).max(10000000).nullable(),
  shippingNote: z.string().trim().max(250).nullable(),
  /** Task Q3: a product put aside for a visit waits this many days after it, then is free again. */
  shopReservationDays: z.number().int().min(1).max(90),
  /** Task 80: questions on the last booking step. */
  askMood: z.boolean(),
  askDrink: z.boolean(),
  drinks: z
    .array(offeredDrinkSchema)
    .max(3)
    .transform((list) => [...new Set(list)]),
  askNote: z.boolean(),
  languages: languagesSchema,
  /** Shown on the booking page; an empty text removes it. */
  description: z
    .string()
    .trim()
    .max(1000)
    .transform((value) => (value === '' ? null : value))
    .nullable(),
  /** Booking terms (regulamin), Markdown; an empty text removes it. */
  bookingTerms: legalText,
  /** Privacy policy, Markdown; an empty text removes it. */
  privacyPolicy: legalText,
};

export const createLocationSchema = z.object({
  ...locationFields,
  slug: locationFields.slug.optional(),
  latitude: locationFields.latitude.optional(),
  longitude: locationFields.longitude.optional(),
  country: country.optional(),
  state: locationFields.state.optional(),
  timezone: locationFields.timezone.optional(),
  currency: locationFields.currency.optional(),
  phone: locationFields.phone.optional(),
  email: locationFields.email.optional(),
  defaultLocale: locationFields.defaultLocale.default('pl'),
  slotStepMinutes: locationFields.slotStepMinutes.default(15),
  minLeadMinutes: locationFields.minLeadMinutes.default(60),
  bookingHorizonDays: locationFields.bookingHorizonDays.default(30),
  clientCancelDeadlineMinutes: locationFields.clientCancelDeadlineMinutes.default(120),
  reminderDaysBefore: locationFields.reminderDaysBefore.default(3),
  reminderHoursBefore: locationFields.reminderHoursBefore.default(3),
  // Owner 08.12.2026: a freed time is held 30 minutes for the client to confirm.
  waitlistHoldMinutes: locationFields.waitlistHoldMinutes.default(30),
  rebookReminderDays: locationFields.rebookReminderDays.default(0),
  rebookReminderText: locationFields.rebookReminderText.optional(),
  birthdayEnabled: locationFields.birthdayEnabled.optional(),
  birthdayDiscountPercent: locationFields.birthdayDiscountPercent.optional(),
  birthdayValidityDays: locationFields.birthdayValidityDays.optional(),
  birthdaySendDaysBefore: locationFields.birthdaySendDaysBefore.optional(),
  winbackEnabled: locationFields.winbackEnabled.optional(),
  winbackDays: locationFields.winbackDays.optional(),
  winbackText: locationFields.winbackText.optional(),
  comebackEnabled: locationFields.comebackEnabled.optional(),
  comebackHabit: locationFields.comebackHabit.optional(),
  comebackDays: locationFields.comebackDays.optional(),
  marketingFromHour: locationFields.marketingFromHour.optional(),
  marketingToHour: locationFields.marketingToHour.optional(),
  onlineBookingEnabled: locationFields.onlineBookingEnabled.default(false),
  shopFulfillment: locationFields.shopFulfillment.optional(),
  shippingPriceGrosze: locationFields.shippingPriceGrosze.optional(),
  freeShippingFromGrosze: locationFields.freeShippingFromGrosze.optional(),
  shippingNote: locationFields.shippingNote.optional(),
  shopReservationDays: locationFields.shopReservationDays.default(14),
  askMood: locationFields.askMood.default(true),
  askDrink: locationFields.askDrink.default(false),
  drinks: locationFields.drinks.default([]),
  askNote: locationFields.askNote.default(true),
  languages: locationFields.languages.default([]),
  description: locationFields.description.optional(),
  bookingTerms: locationFields.bookingTerms.optional(),
  privacyPolicy: locationFields.privacyPolicy.optional(),
});

export const updateLocationSchema = z
  .object(locationFields)
  .partial()
  .extend({
    brandColor: z
      .enum(BRAND_COLORS)
      .nullable()
      .transform((color) => (color === '#111111' ? null : color))
      .optional()
      .describe('Owner only. The colour clients see on the salon page and in the booking'),
    handyTimesFirst: z
      .boolean()
      .optional()
      .describe('Show first the free times that leave no gap too short for a visit'),
    shopLowStockAt: z.number().int().min(0).max(100_000).nullable().optional(),
    shopPaused: z.boolean().optional(),
    controlledAccounting: z
      .boolean()
      .optional()
      .describe(
        'For older apps. A changed value sets settlementMode and countCash: true = required and counting, false = managers and no counting. Ignored next to the new fields.',
      ),
    settlementMode: z.enum(SETTLEMENT_MODES).optional(),
    countCash: z.boolean().optional(),
    drinkMenu: menuInput.optional(),
    /** The version you read; a mismatch means someone else changed the location meanwhile. */
    version: z.number().int().min(1),
  });

export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;
export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;
export type CreateLocationInput = z.infer<typeof createLocationSchema>;
export type UpdateLocationInput = z.infer<typeof updateLocationSchema>;
