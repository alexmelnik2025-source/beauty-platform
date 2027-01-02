import { z } from 'zod';
import { languageSchema, skillSchema, specialtySchema } from '../common/enums.schemas';
import { responseSchema } from '../common/openapi';

/** "Powiadom o wolnym terminie" for a search that found nobody (owner 02.01.2027). */
export const searchAlertSchema = responseSchema(
  'SearchAlert',
  z.strictObject({
    id: z.string(),
    q: z.string().nullable(),
    specialty: specialtySchema.nullable(),
    skills: z.array(skillSchema),
    language: z.array(languageSchema),
    date: z.string(),
    fromMinute: z.number().int().nullable(),
    toMinute: z.number().int().nullable(),
    maxPriceGrosze: z.number().int().nullable(),
    currency: z.string().nullable(),
    specialist: z
      .strictObject({ id: z.string(), name: z.string() })
      .nullable()
      .describe('The search was for this one; null = anybody'),
    salon: z.strictObject({ slug: z.string(), name: z.string() }).nullable(),
    status: z
      .enum(['waiting', 'notified'])
      .describe('notified = the one message was sent; the alert is over'),
    createdAt: z.string().datetime(),
    notifiedAt: z.string().datetime().nullable(),
  }),
);
export type SearchAlertResponse = z.infer<typeof searchAlertSchema>;

export const searchAlertsSchema = responseSchema(
  'SearchAlerts',
  z.strictObject({ items: z.array(searchAlertSchema) }),
);
export type SearchAlertsResponse = z.infer<typeof searchAlertsSchema>;
