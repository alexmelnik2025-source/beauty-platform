import { z } from 'zod';
import { languageSchema, skillSchema, specialtySchema } from '../common/enums.schemas';
import { responseSchema } from '../common/openapi';

export const serviceCategorySchema = responseSchema(
  'ServiceCategory',
  z.strictObject({
    id: z.string(),
    name: z.string(),
    sortOrder: z.number().int(),
    version: z.number().int(),
  }),
);
export type ServiceCategoryResponse = z.infer<typeof serviceCategorySchema>;

export const serviceCategoryListSchema = responseSchema(
  'ServiceCategoryList',
  z.array(serviceCategorySchema),
);

export const serviceSchema = responseSchema(
  'Service',
  z.strictObject({
    id: z.string(),
    locationId: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    durationMinutes: z.number().int(),
    bufferMinutes: z
      .number()
      .int()
      .describe('Cleanup after the service: blocks the staff member, not shown to clients'),
    priceGrosze: z.number().int().describe('Hundredths of the location currency: 50.00 = 5000'),
    active: z.boolean(),
    sortOrder: z.number().int(),
    categoryId: z.string().nullable(),
    color: z.string().nullable().describe('Calendar colour, #RRGGBB'),
    photoUrl: z.string().nullable().optional(),
    wishPhotos: z
      .boolean()
      .describe('Task 80b: clients may add up to 3 example photos when booking it'),
    version: z.number().int(),
    createdAt: z.string(),
    updatedAt: z.string(),
    staffIds: z
      .array(z.string())
      .describe('Specialists who perform it; empty = clients cannot book it online'),
  }),
);
export type ServiceResponse = z.infer<typeof serviceSchema>;

export const serviceListSchema = responseSchema('ServiceList', z.array(serviceSchema));

export const staffSchema = responseSchema(
  'Staff',
  z.strictObject({
    id: z.string(),
    locationId: z.string(),
    userId: z.string().nullable().describe('The team member’s account, when they have one'),
    displayName: z.string().describe('Shown to clients'),
    handle: z
      .string()
      .describe(
        'The end of the link to this specialist’s page, after the salon’s slug; made from the name once',
      ),
    bio: z.string().nullable(),
    languages: z.array(languageSchema),
    specialties: z
      .array(specialtySchema)
      .describe('What the specialist does, main one first; shown to clients'),
    customSpecialty: z.string().nullable().describe('The salon’s own words, shown after the list'),
    skills: z
      .array(skillSchema)
      .describe('Owner 02.01.2027: what the salon marked the specialist is good at; public'),
    active: z.boolean(),
    sortOrder: z.number().int(),
    version: z.number().int(),
    serviceIds: z.array(z.string()),
    photoUrl: z.string().nullable().describe('/v1/public/photos/<id>; null when there is none'),
    createdAt: z.string(),
    updatedAt: z.string(),
  }),
);
export type StaffResponse = z.infer<typeof staffSchema>;

export const staffListSchema = responseSchema('StaffList', z.array(staffSchema));

const interval = z.strictObject({
  start: z.string().describe('Location-local HH:MM'),
  end: z.string().describe('HH:MM; 24:00 = end of day'),
});

export const hoursConflictSchema = responseSchema(
  'HoursConflict',
  z.object({
    error: z.object({
      code: z.enum(['APPOINTMENTS_IN_THE_WAY', 'VERSION_CONFLICT']),
      message: z.string(),
      requestId: z.string().optional(),
    }),
    confirmHours: z.string().optional(),
    affectedCount: z.number().int().optional(),
    affectedVisits: z
      .array(z.object({ id: z.string(), startAt: z.string(), endAt: z.string() }))
      .optional()
      .describe('Only for visible visits, times in UTC.'),
  }),
);

export const workingHoursSchema = responseSchema(
  'WorkingHours',
  z.strictObject({
    timezone: z.string(),
    weekly: z.array(
      z.strictObject({
        weekday: z.number().int().describe('ISO weekday: 1 = Monday … 7 = Sunday'),
        intervals: z.array(interval),
      }),
    ),
    overrides: z
      .array(z.strictObject({ date: z.string(), intervals: z.array(interval) }))
      .describe('Special days from today on; no intervals = day off'),
  }),
);
export type WorkingHoursResponse = z.infer<typeof workingHoursSchema>;

export const timeOffSchema = responseSchema(
  'TimeOff',
  z.strictObject({
    id: z.string(),
    start: z.string().describe("Location-local, 'YYYY-MM-DDTHH:mm'"),
    end: z.string(),
    startsAt: z.string().describe('Instant, ISO 8601 UTC'),
    endsAt: z.string(),
    note: z.string().nullable(),
  }),
);
export type TimeOffResponse = z.infer<typeof timeOffSchema>;

export const timeOffListSchema = responseSchema('TimeOffList', z.array(timeOffSchema));
