import { z } from 'zod';
import { skillSchema, specialtySchema } from '../common/enums.schemas';
import { responseSchema } from '../common/openapi';

/** "Ulubione → Specjaliści" (owner 02.01.2027): only public data, newest first. */
export const favoriteSpecialistsSchema = responseSchema(
  'FavoriteSpecialists',
  z.strictObject({
    items: z.array(
      z.strictObject({
        staffId: z.string(),
        name: z.string(),
        photoUrl: z.string().nullable(),
        specialties: z.array(specialtySchema),
        customSpecialty: z.string().nullable(),
        skills: z.array(skillSchema),
        rating: z.number().nullable(),
        reviewCount: z.number().int(),
        salon: z.strictObject({
          slug: z.string(),
          name: z.string(),
          addressLine: z.string(),
          city: z.string(),
          timezone: z.string(),
        }),
        bookable: z
          .boolean()
          .describe(
            'false = "no longer takes bookings here", for whatever reason; then only the name and the salon are given',
          ),
        serviceId: z
          .string()
          .nullable()
          .describe('The shortest service, the one `nearestTime` is for; null when not bookable'),
        nearestTime: z
          .strictObject({ start: z.string(), date: z.string(), time: z.string() })
          .nullable(),
        noTimesUntil: z
          .string()
          .nullable()
          .describe('"Brak terminów do …": the last day the salon takes bookings for'),
        addedAt: z.string().datetime(),
      }),
    ),
  }),
);
export type FavoriteSpecialistsResponse = z.infer<typeof favoriteSpecialistsSchema>;
