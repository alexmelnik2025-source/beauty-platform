import { z } from 'zod';
import { languageSchema, skillSchema, specialtySchema } from '../common/enums.schemas';
import { responseSchema } from '../common/openapi';
import { offerTimeSchema } from '../search/offers.schemas';
import { portfolioSchema } from './profile-photos.schemas';
import { isSupportedInstant } from './time';

/** Owner 02.01.2027: the nearest free time on the first screen of a salon. */
export const nearestTimeSchema = responseSchema(
  'PublicNearestTime',
  z.strictObject({
    today: z.string().describe('The date at the salon now, YYYY-MM-DD: for "today", "tomorrow"'),
    currency: z.string(),
    nearest: offerTimeSchema
      .extend({
        serviceId: z.string(),
        serviceName: z.string(),
        staffId: z.string(),
        staffName: z.string(),
        durationMinutes: z.number().int().describe('This specialist’s own'),
      })
      .nullable()
      .describe(
        'For the service booked most in this salon in the last 90 days (else the first on the list). null = no free time within 7 days: show nothing',
      ),
  }),
);
export type NearestTimeResponse = z.infer<typeof nearestTimeSchema>;

const specialistTimesSchema = responseSchema(
  'SalonSpecialistTimes',
  z.strictObject({
    staffId: z.string(),
    handle: z.string().describe('For the link to their page'),
    name: z.string(),
    photoUrl: z.string().nullable(),
    specialties: z.array(specialtySchema),
    customSpecialty: z.string().nullable(),
    rating: z.number().nullable(),
    reviewCount: z.number().int(),
    service: z.strictObject({
      id: z.string(),
      name: z.string(),
      durationMinutes: z.number().int().describe('This specialist’s own'),
      priceGrosze: z.number().int().describe('This specialist’s own, before any happy hour'),
    }),
    times: z.array(offerTimeSchema),
  }),
);
export type SpecialistTimes = z.infer<typeof specialistTimesSchema>;

export const alternativesInputSchema = z.strictObject({
  serviceId: z.uuid(),
  staffId: z.uuid().optional().describe('The chosen specialist; omit for "anyone"'),
  start: z.iso
    .datetime({ offset: true })
    .transform((value) => Date.parse(value))
    .refine(isSupportedInstant, 'start is out of range')
    .describe('The time that was lost'),
  holdToken: z
    .string()
    .min(20)
    .max(200)
    .optional()
    .describe('The time this client still holds (changing the time): it does not count as taken'),
});
export type AlternativesInput = z.infer<typeof alternativesInputSchema>;

export const alternativesSchema = responseSchema(
  'TimeAlternatives',
  z.strictObject({
    today: z.string(),
    timezone: z.string(),
    currency: z.string(),
    lost: z.strictObject({
      start: z.string(),
      date: z.string().describe('Salon’s local date'),
      time: z.string().describe('Salon’s local HH:MM'),
    }),
    stillFree: z
      .boolean()
      .describe('true = the time can be booked after all (given back meanwhile): offer it first'),
    nearest: z
      .array(
        offerTimeSchema.extend({
          staffId: z.string(),
          staffName: z.string(),
          durationMinutes: z.number().int(),
        }),
      )
      .describe(
        'Up to 3 nearest times of the chosen specialist (of anyone, when nobody was chosen): of the same day first, then up to 7 days later. Look at `date` for the heading',
      ),
    sameHour: z
      .array(specialistTimesSchema)
      .describe('Up to 10 others free at exactly the lost time; `times` holds that one time'),
  }),
);
export type AlternativesResponse = z.infer<typeof alternativesSchema>;

export const specialistPageQuerySchema = z.object({ serviceId: z.uuid().optional() });

export const specialistPageSchema = responseSchema(
  'SpecialistPage',
  z.strictObject({
    staffId: z.string(),
    handle: z.string().describe('The current one: replace an older one in the address with it'),
    name: z.string(),
    bookable: z
      .boolean()
      .describe(
        'false = "już tu nie przyjmuje": only the name is given, show `others` and the salon',
      ),
    today: z.string().describe('The date at the salon now, YYYY-MM-DD'),
    salon: z.strictObject({
      slug: z.string(),
      name: z.string(),
      addressLine: z.string(),
      city: z.string(),
      postalCode: z.string(),
      state: z.string().nullable(),
      phone: z.string().nullable(),
      timezone: z.string(),
      currency: z.string(),
      photoUrl: z.string().nullable().describe('The cover'),
    }),
    profile: z
      .strictObject({
        photoUrl: z.string().nullable(),
        bio: z.string().nullable(),
        languages: z.array(languageSchema),
        specialties: z.array(specialtySchema).describe('Main one first'),
        customSpecialty: z.string().nullable(),
        skills: z.array(skillSchema),
        rating: z.number().nullable().describe('As on the salon page'),
        reviewCount: z.number().int(),
        works: portfolioSchema,
        services: z
          .array(
            z.strictObject({
              id: z.string(),
              name: z.string(),
              description: z.string().nullable(),
              photoUrl: z.string().nullable(),
              priceGrosze: z.number().int().describe('This specialist’s own'),
              durationMinutes: z.number().int().describe('This specialist’s own'),
            }),
          )
          .describe('In the order of the price list'),
      })
      .nullable()
      .describe('null when not bookable'),
    timesFor: z
      .string()
      .nullable()
      .describe(
        'The service of `times`: the one asked for, else the one booked with this specialist most in the last 90 days, else the first',
      ),
    times: z.array(offerTimeSchema).describe('Up to 3 nearest'),
    timesCheckedUntil: z
      .string()
      .describe('Free times were looked for up to this day; later ones may exist'),
    others: z
      .array(specialistTimesSchema)
      .describe('Only when not bookable: up to 10 others of the salon, each with up to 3 times'),
  }),
);
export type SpecialistPageResponse = z.infer<typeof specialistPageSchema>;
