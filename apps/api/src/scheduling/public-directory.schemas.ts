import { z } from 'zod';
import { languageSchema, specialtySchema } from '../common/enums.schemas';
import { responseSchema } from '../common/openapi';
import { checkPageOffset, queryInt } from '../common/query.schemas';

const directoryParams = z.strictObject({
  /**
   * Task 192: one language or several, comma-separated (`uk,ru,be`): salons where at least one of
   * them is spoken (OR).
   */
  language: z
    .string()
    .transform((value) => value.split(',').map((code) => code.trim()))
    .pipe(z.array(languageSchema).max(languageSchema.options.length))
    .transform((codes) => [...new Set(codes)])
    .optional(),
  /**
   * Task 180b: "Czego szukasz?" - words in the salon's name, city, street or a service it books
   * online; letters with or without Polish (and Turkish, Albanian) marks match alike.
   */
  q: z.string().trim().min(1).max(100).optional(),
  /** Task 160: the kind of place — salons where an active specialist does this. */
  specialty: specialtySchema.optional(),
  /**
   * Task 180b: "W pobliżu" — `latitude,longitude` of the client (the phone or browser asks first);
   * the nearest salons first, with `distanceKm`. Salons without a place on the map come last.
   */
  near: z
    .string()
    .regex(/^-?\d{1,2}(\.\d+)?,-?\d{1,3}(\.\d+)?$/)
    .transform((value) => {
      const [latitude, longitude] = value.split(',').map(Number) as [number, number];
      return { latitude, longitude };
    })
    .pipe(
      z.object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
      }),
    )
    .optional(),
  /**
   * Task 365: "Otwarte teraz" — only salons open right now by today's real hours (special days,
   * vacations and salon-wide blocks included), in each salon's own time zone.
   */
  openNow: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  /**
   * Task 378: "Najlepiej oceniane" — `rating` puts the salons with the best stars first (average,
   * then the number of reviews); salons without stars follow in the usual order. Wins over the
   * order of `near` (the distance is still shown).
   */
  sort: z.enum(['rating']).optional(),
  /**
   * Task 400: "Inne salony w pobliżu" on a salon page — the salons nearest to this salon (by its
   * slug), without it, with `distanceKm` from it. Nothing when it has no place on the map or is not
   * in the catalogue. Used instead of `near`.
   */
  nearSalon: z.string().trim().min(1).max(100).optional(),
  page: queryInt(1).default(1),
  pageSize: queryInt(1, 50).default(12),
});

export const publicDirectoryQuerySchema = directoryParams.superRefine(checkPageOffset);

export const publicDirectorySchema = responseSchema(
  'PublicSalonDirectory',
  z.strictObject({
    items: z.array(
      z.strictObject({
        slug: z.string(),
        name: z.string(),
        addressLine: z.string(),
        city: z.string(),
        postalCode: z.string(),
        state: z.string().nullable().describe('"TX" in the USA, null elsewhere'),
        languages: z.array(languageSchema),
        latitude: z.number().nullable(),
        longitude: z.number().nullable(),
        /** ISO 4217 code of the salon's prices. */
        currency: z.string(),
        /**
         * Task 91: the lowest price a client can book there ("od 50 zł"), in hundredths of `currency`,
         * counting each specialist's own price; free services are left out. Null when every service is free.
         */
        priceFromGrosze: z.number().int().nullable(),
        /**
         * Owner 02.01.2027: when the words name a service, `priceFromGrosze` is the price of it ("od
         * 120 zł" for a haircut, never the salon's cheapest styling) and this is its name; else null.
         */
        priceServiceName: z.string().nullable(),
        /**
         * Task 160: how many active specialists speak the `language` asked for (task 192: at least one
         * of them); null without it.
         */
        staffSpeaking: z.number().int().nullable(),
        /** Task 160: what its active specialists do (the kind of place: barber, nails…). */
        specialties: z.array(specialtySchema),
        /** Task 160: the salon's first photo for the map's card; null without photos. */
        photoUrl: z.string().nullable(),
        /** Task 180b: kilometres from `near` (one decimal); null without `near` or a place on the map. */
        distanceKm: z.number().nullable(),
        /**
         * Task 180b: the stars on the card — average of the salon's reviews (one decimal) and their
         * number; null and 0 while the salon does not collect reviews (165b) or has none yet.
         */
        rating: z.number().nullable(),
        reviewCount: z.number().int(),
        /** Task 363: the salon's time zone — "Otwarte teraz" is counted in it. */
        timezone: z.string(),
        /**
         * Task 363: today's real hours at the salon (special days, vacations and salon-wide blocks
         * included), as on the salon page (`todayHours`); empty = closed today.
         */
        todayHours: z.array(z.strictObject({ start: z.string(), end: z.string() })),
      }),
    ),
    /** Task 160: salons per spoken language, with the other filters (the "UA (12)" chips). */
    languageCounts: z.record(languageSchema, z.number().int()),
    /** Task 160: salons per kind of place, with the language filter. */
    specialtyCounts: z.record(specialtySchema, z.number().int()),
    /**
     * Task 365: how many of the salons found (with every other filter, without `openNow`) are open
     * right now — the number on the "Otwarte teraz" chip.
     */
    openNowCount: z.number().int(),
    /** "Wyniki dla: …": nothing is written as typed in `q`, this was searched instead; else null. */
    correctedQuery: z.string().nullable(),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    pageCount: z.number().int(),
  }),
);

export type PublicDirectoryQuery = z.infer<typeof publicDirectoryQuerySchema>;
export type PublicDirectoryResponse = z.infer<typeof publicDirectorySchema>;
