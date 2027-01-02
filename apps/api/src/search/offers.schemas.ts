import { z } from 'zod';
import { languageSchema, skillSchema, specialtySchema } from '../common/enums.schemas';
import { responseSchema } from '../common/openapi';
import { checkPageOffset } from '../common/query.schemas';
import { localDateSchema } from '../scheduling/scheduling.schemas';

/**
 * Owner 02.01.2027: the search for a specialist. One result is one specialist with one service
 * they do, its own price and its own free times: every condition is met by that pair alone.
 *
 * The conditions travel in the body: an address with the client's place in it would end up in the
 * web server's log.
 */
export const SORTS = ['soonest', 'price', 'distance', 'rating'] as const;

const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);
const minute = z.number().int().min(0).max(1440);
const uniq = <T>(list: T[]) => [...new Set(list)];

/** What is searched for: kept by an alert too. */
export const offerConditions = {
  q: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe('Service, specialist, salon, city, street; any of our languages, marks optional'),
  specialty: specialtySchema.optional(),
  skills: z
    .array(skillSchema)
    .max(skillSchema.options.length)
    .transform(uniq)
    .optional()
    .describe('Every one of them, as the salon marked it. A chosen suggestion gives it'),
  language: z
    .array(languageSchema)
    .max(languageSchema.options.length)
    .transform(uniq)
    .optional()
    .describe('Spoken by the specialist: any one of them'),
  date: localDateSchema.optional().describe('The day in each salon’s time zone; omit = any day'),
  fromMinute: minute
    .optional()
    .describe('Visits starting at or after it: minutes after midnight, salon time (17:00 = 1020)'),
  toMinute: minute.optional().describe('Visits starting before it (12:00 = 720)'),
  maxPriceGrosze: z
    .number()
    .int()
    .min(0)
    .max(10_000_000)
    .optional()
    .describe('The specialist’s own price, hundredths of `currency`; needs `currency`'),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional()
    .describe('ISO 4217: only salons with prices in it'),
  staffId: z.uuid().optional().describe('One specialist (a chosen suggestion)'),
  salon: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe('One salon (slug): every specialist of it, without the limit of `perSalon`'),
};

const place = {
  near: z
    .strictObject({ latitude, longitude })
    .optional()
    .describe('The client’s place: never stored or logged'),
  radiusKm: z.number().min(0.1).max(500).optional().describe('Needs `near`'),
  bounds: z
    .strictObject({ south: latitude, west: longitude, north: latitude, east: longitude })
    .optional()
    .describe('"Szukaj w tym obszarze": the part of the map on the screen'),
};

type Conditions = {
  fromMinute?: number;
  toMinute?: number;
  maxPriceGrosze?: number;
  currency?: string;
  near?: unknown;
  radiusKm?: number;
  bounds?: { south: number; north: number };
};

function checkConditions(v: Conditions, ctx: z.RefinementCtx): void {
  const needs = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message });
  if (v.fromMinute !== undefined && v.toMinute !== undefined && v.fromMinute >= v.toMinute)
    needs('toMinute', 'must be after fromMinute');
  if (v.maxPriceGrosze !== undefined && !v.currency) needs('currency', 'needed with a price');
  if (v.radiusKm !== undefined && !v.near) needs('near', 'needed with radiusKm');
  if (v.bounds && v.bounds.south > v.bounds.north) needs('bounds', 'south is above north');
}

const searchFields = z.strictObject({
  ...offerConditions,
  ...place,
  sort: z
    .enum(SORTS)
    .default('soonest')
    .describe('`distance` needs `near`, `price` needs `currency`'),
  perSalon: z.number().int().min(1).max(2).default(2),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(50).default(20),
});

export const offersSearchSchema = searchFields.superRefine((v, ctx) => {
  checkConditions(v, ctx);
  checkPageOffset(v, ctx);
  if (v.sort === 'distance' && !v.near)
    ctx.addIssue({ code: 'custom', path: ['near'], message: 'needed to sort by distance' });
  if (v.sort === 'price' && !v.currency)
    ctx.addIssue({ code: 'custom', path: ['currency'], message: 'needed to sort by price' });
});
export type OffersSearchInput = z.infer<typeof offersSearchSchema>;

/** "Powiadom mnie" under an empty search. */
export const createSearchAlertSchema = z
  .strictObject({
    ...offerConditions,
    date: localDateSchema.describe('The day in each salon’s time zone'),
    ...place,
  })
  .superRefine(checkConditions);
export type CreateSearchAlertInput = z.infer<typeof createSearchAlertSchema>;

export const offerTimeSchema = z.strictObject({
  start: z.string().describe('Instant, ISO 8601 UTC: what the booking takes'),
  date: z.string().describe('Salon’s local date'),
  time: z.string().describe('Salon’s local HH:MM'),
  priceGrosze: z.number().int().describe('What a visit at this time costs'),
  discountPercent: z
    .number()
    .int()
    .nullable()
    .describe('The happy-hour discount of this very time; null = none'),
});
export type OfferTime = z.infer<typeof offerTimeSchema>;

const offerSchema = z.strictObject({
  staffId: z.string(),
  specialistName: z.string().describe('As on the salon page'),
  specialistPhotoUrl: z.string().nullable(),
  specialties: z.array(specialtySchema),
  customSpecialty: z.string().nullable(),
  skills: z
    .array(skillSchema)
    .describe('Only what the salon marked: show nothing when the searched one is missing'),
  languages: z.array(languageSchema),
  rating: z.number().nullable().describe('Of this specialist, one decimal; null = no reviews'),
  reviewCount: z.number().int(),
  salon: z.strictObject({
    slug: z.string(),
    name: z.string(),
    addressLine: z.string(),
    city: z.string(),
    postalCode: z.string(),
    state: z.string().nullable(),
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    timezone: z.string(),
    currency: z.string(),
  }),
  service: z.strictObject({
    id: z.string(),
    name: z.string(),
    durationMinutes: z.number().int().describe('This specialist’s own'),
    priceGrosze: z.number().int().describe('This specialist’s own, before any happy hour'),
  }),
  matchedBy: z
    .enum(['service', 'specialist', 'salon', 'any'])
    .describe(
      'What the words named. Only with `service` was this service asked for: otherwise it is an example and its price should not stand for the specialist',
    ),
  workPhotoUrl: z
    .string()
    .nullable()
    .describe('A work of THIS specialist and THIS service; null = show the portrait or a letter'),
  works: z
    .array(z.strictObject({ id: z.string(), url: z.string(), caption: z.string() }))
    .describe('Up to 3 works of this specialist, any service: for the specialist’s card'),
  distanceKm: z.number().nullable().describe('From `near`, one decimal'),
  times: z
    .array(offerTimeSchema)
    .describe(
      'Up to 3 nearest free times that meet every condition; empty only without a day, hours',
    ),
  moreInSalon: z
    .number()
    .int()
    .describe('Other fitting specialists of the salon that are not in the list: see `salon`'),
});
export type Offer = z.infer<typeof offerSchema>;

const changeSchema = z.strictObject({
  q: z.string().nullable().optional(),
  date: z.string().optional(),
  fromMinute: z.number().int().nullable().optional(),
  toMinute: z.number().int().nullable().optional(),
  radiusKm: z.number().optional(),
  maxPriceGrosze: z.number().int().optional(),
  skills: z.array(skillSchema).optional(),
  language: z.array(languageSchema).optional(),
  specialty: z.null().optional(),
});

const alternativeSchema = z.strictObject({
  condition: z.enum(['date', 'time', 'radius', 'price', 'skills', 'language', 'specialty']),
  change: changeSchema.describe(
    'Put these fields over the same search (null or [] = take the condition away)',
  ),
  specialists: z.number().int().describe('How many it finds, counted for real'),
  countIsComplete: z.boolean().describe('false = at least so many'),
});
export type OfferAlternative = z.infer<typeof alternativeSchema>;

export const offersSchema = responseSchema(
  'OfferSearch',
  z.strictObject({
    items: z.array(offerSchema),
    total: z.number().int().describe('Specialists found (each once), also those in moreInSalon'),
    totalIsComplete: z
      .boolean()
      .describe(
        'false = not everyone could be looked at: say "ponad N", and never "nobody" when total is 0',
      ),
    page: z.number().int(),
    pageSize: z.number().int(),
    pageCount: z.number().int(),
    searchedFor: z
      .enum(['service', 'specialist', 'salon', 'any'])
      .describe('What the words named: with `salon` show salon cards (GET /public/locations)'),
    correctedQuery: z
      .string()
      .nullable()
      .describe('"Wyniki dla: …": nothing was written as typed, this was searched instead'),
    understoodSkills: z
      .array(skillSchema)
      .describe(
        'Skills named by the words or asked for: everyone found has them, or the service says it',
      ),
    alternatives: z
      .array(alternativeSchema)
      .describe('Only when nobody fits: one changed condition each, nearest to what was asked'),
  }),
);
export type OffersResponse = z.infer<typeof offersSchema>;

export const suggestionsSearchSchema = z.strictObject({
  q: z.string().trim().min(2).max(100),
});
export type SuggestionsInput = z.infer<typeof suggestionsSearchSchema>;

export const suggestionsSchema = responseSchema(
  'SearchSuggestions',
  z.strictObject({
    services: z.array(
      z.strictObject({
        q: z.string().describe('The service as salons write it: show it and search with it'),
        skills: z.array(skillSchema).describe('Show after the name, search with it'),
        specialists: z
          .number()
          .int()
          .describe('Who have a service with this name; the search may find more'),
      }),
    ),
    specialists: z.array(
      z.strictObject({
        staffId: z.string(),
        name: z.string(),
        photoUrl: z.string().nullable(),
        specialties: z.array(specialtySchema),
        customSpecialty: z.string().nullable(),
        salonSlug: z.string(),
        salonName: z.string(),
      }),
    ),
    salons: z.array(
      z.strictObject({
        slug: z.string(),
        name: z.string(),
        addressLine: z.string(),
        city: z.string(),
        photoUrl: z.string().nullable(),
      }),
    ),
    correctedQuery: z.string().nullable(),
  }),
);
export type SuggestionsResponse = z.infer<typeof suggestionsSchema>;
