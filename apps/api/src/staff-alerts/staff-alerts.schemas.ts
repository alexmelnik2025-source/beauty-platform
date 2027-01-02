import { z } from 'zod';
import { responseSchema } from '../common/openapi';

/**
 * Automation (owner 08.12.2026): «Ustawienia powiadomień» — what the app tells the people of
 * the salon by itself. Every switch is on until the salon turns it off.
 */
export const updateStaffAlertSettingsSchema = z
  .object({
    version: z.number().int().min(0).describe('0 before the first save, then the returned version'),
    morningSummary: z
      .boolean()
      .optional()
      .describe('AU-C1: at 08:30 the plan of the day to owners, managers and each specialist'),
    unclosedVisits: z
      .boolean()
      .optional()
      .describe('AU-C2: at 22:00 the visits of the day not closed yet'),
    syncFailure: z
      .boolean()
      .optional()
      .describe('AU-C6: the owner is told when Base fails twice in a row (also by e-mail)'),
    lowStock: z
      .boolean()
      .optional()
      .describe('AU-C7: «Kończy się» when a product drops to its level (set on the product)'),
    shopOrders: z
      .boolean()
      .optional()
      .describe('A new shop order, or one its client cancelled: to those who may see the orders'),
    newReviews: z
      .boolean()
      .optional()
      .describe('New reviews and private messages for owners and location managers'),
    awaitingApproval: z
      .boolean()
      .optional()
      .describe('AU-C9: an online booking waits for approval longer than the hours below'),
    awaitingApprovalHours: z.number().int().min(1).max(48).optional(),
    tillDifferenceGrosze: z
      .number()
      .int()
      .min(0)
      .max(1_000_000)
      .optional()
      .describe('AU-C3: «Zamknij kasę» warns above this difference (hundredths; 1000 = 10 zł)'),
    monthlySummary: z
      .boolean()
      .optional()
      .describe('AU-C4: on the 1st at 09:00 the owners get the summary of the month before'),
    masterStatement: z
      .boolean()
      .optional()
      .describe('AU-C10: on the 1st each specialist gets their own statement of the month before'),
    noShowRebookOffer: z
      .boolean()
      .optional()
      .describe(
        'AU-C8: the button «Wyślij propozycję nowego terminu» on a visit marked «Nie przyszedł» (off by default)',
      ),
  })
  .strict();
export type UpdateStaffAlertSettingsInput = z.infer<typeof updateStaffAlertSettingsSchema>;

export const staffAlertSettingsSchema = responseSchema(
  'StaffAlertSettings',
  z.strictObject({
    morningSummary: z.boolean(),
    unclosedVisits: z.boolean(),
    syncFailure: z.boolean(),
    lowStock: z.boolean(),
    shopOrders: z.boolean(),
    newReviews: z.boolean(),
    awaitingApproval: z.boolean(),
    awaitingApprovalHours: z.number().int(),
    tillDifferenceGrosze: z.number().int(),
    monthlySummary: z.boolean(),
    masterStatement: z.boolean(),
    noShowRebookOffer: z.boolean(),
    version: z.number().int().describe('0 = never saved (defaults: everything on)'),
  }),
);
export type StaffAlertSettingsResponse = z.infer<typeof staffAlertSettingsSchema>;

export const DEFAULT_STAFF_ALERT_SETTINGS = {
  morningSummary: true,
  unclosedVisits: true,
  syncFailure: true,
  lowStock: true,
  shopOrders: true,
  newReviews: true,
  awaitingApproval: true,
  awaitingApprovalHours: 2,
  tillDifferenceGrosze: 1000,
  monthlySummary: true,
  masterStatement: true,
  noShowRebookOffer: false,
} as const;
export type StaffAlertSwitches = {
  -readonly [
    K in keyof typeof DEFAULT_STAFF_ALERT_SETTINGS
  ]: (typeof DEFAULT_STAFF_ALERT_SETTINGS)[K] extends boolean ? boolean : number;
};
