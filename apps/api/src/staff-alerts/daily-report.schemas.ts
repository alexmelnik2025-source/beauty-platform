import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import { localDateSchema } from '../scheduling/scheduling.schemas';

export const sections = ['money', 'visits', 'products', 'unclosed', 'till', 'tomorrow'] as const;
const preferences = z.strictObject({
  enabled: z.boolean(),
  email: z.boolean().describe('Also send the selected sections to my account email'),
  sendTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable()
    .describe('Salon-local HH:MM, null for 30 minutes after the last shift'),
  sections: z
    .array(z.enum(sections))
    .min(1)
    .max(sections.length)
    .refine((items) => new Set(items).size === items.length),
});
const version = z.number().int().nonnegative();
export const settingsQuery = z.strictObject({
  membershipId: z.uuid().optional(),
});
export const dailySettingsInput = preferences.partial().extend({
  version,
  granted: z
    .boolean()
    .optional()
    .describe('Only the owner can grant or revoke another member’s access'),
});
export type DailySettingsInput = z.infer<typeof dailySettingsInput>;
export const dailySettingsSchema = responseSchema(
  'DailyReportSettings',
  preferences.extend({
    version,
    granted: z.boolean().describe('Owners always have access. Others also need viewReports.'),
  }),
);
export type DailySettings = z.infer<typeof dailySettingsSchema>;

export const dailyQuery = z.strictObject({ date: localDateSchema });
const count = z.number().int();
export const dailyReportSchema = responseSchema(
  'DailyReport',
  z.strictObject({
    date: localDateSchema,
    currency: z.string(),
    money: z
      .strictObject({
        revenueGrosze: count.describe('Paid services after discounts, in hundredths'),
        planGrosze: count.nullable().describe('Salon target if available, never a personal goal'),
        occupancyPercent: count,
      })
      .optional(),
    visits: z
      .strictObject({
        total: count.describe('Excludes cancellations'),
        completed: count,
        noShow: count,
        cancelled: count,
      })
      .optional(),
    products: z.strictObject({ quantity: count, totalGrosze: count }).optional(),
    unclosed: z
      .strictObject({
        total: count,
        visits: z
          .array(
            z.strictObject({ appointmentId: z.string(), time: z.string(), staffName: z.string() }),
          )
          .describe('Empty without permission to work with all visits'),
      })
      .optional(),
    till: z.strictObject({ closed: z.boolean() }).optional(),
    tomorrow: z
      .strictObject({ date: localDateSchema, visits: count, occupancyPercent: count })
      .optional(),
  }),
);
export type DailyReport = z.infer<typeof dailyReportSchema>;
