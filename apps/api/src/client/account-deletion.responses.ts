import { z } from 'zod';
import { responseSchema } from '../common/openapi';

const money = { amountGrosze: z.number().int(), currency: z.string().describe('ISO 4217') };
const salonName = z.string();

export const deletedVisitSchema = z.strictObject({
  id: z.string(),
  salonName,
  serviceName: z.string(),
  start: z.string(),
  timezone: z.string(),
});

export const accountDeletionPreviewSchema = responseSchema(
  'ClientAccountDeletion',
  z.strictObject({
    email: z.string(),
    codeRequired: z
      .boolean()
      .describe('The sign-in is not recent: ask for a code from POST /client/auth/code'),
    revision: z.string().describe('Send it back, so that nothing is deleted that was not shown'),
    blockers: z
      .array(
        z.strictObject({
          kind: z.enum(['order_shipped', 'visit_in_progress']),
          salonName,
          name: z.string().describe('The number of the order or the name of the service'),
        }),
      )
      .describe('Must be finished first; the account cannot be deleted until this is empty'),
    bonuses: z.array(z.strictObject({ salonName, ...money })).describe('Lost'),
    coupons: z.array(z.strictObject({ salonName, name: z.string() })).describe('Lost'),
    vouchers: z
      .array(
        z.strictObject({
          id: z.string(),
          salonName,
          code: z.string(),
          balanceGrosze: z.number().int(),
          currency: z.string().describe('ISO 4217'),
          validUntil: z.string().nullable(),
        }),
      )
      .describe('Stay valid by their code'),
    visits: z
      .array(
        deletedVisitSchema.extend({
          customerName: z
            .string()
            .nullable()
            .describe("The name on the salon's card when it is not the client's own, else null"),
        }),
      )
      .describe('Cancelled, soonest first'),
    orders: z
      .array(z.strictObject({ id: z.string(), salonName, number: z.string() }))
      .describe('Not paid and not handed over yet: cancelled'),
    products: z
      .array(z.strictObject({ salonName, name: z.string(), quantity: z.number().int() }))
      .describe('Put aside after a visit: released'),
    voucherOrders: z.array(z.strictObject({ salonName, ...money })).describe('Not paid: cancelled'),
    waitlist: z
      .array(z.strictObject({ salonName, serviceName: z.string(), date: z.string() }))
      .describe('Places on waiting lists: closed'),
    banKept: z
      .boolean()
      .describe(
        'A salon keeps its limit on online booking for 24 months, without the name; not said which',
      ),
  }),
);
export type AccountDeletionPreview = z.infer<typeof accountDeletionPreviewSchema>;

export const accountDeletedSchema = responseSchema(
  'ClientAccountDeleted',
  z.strictObject({
    visits: z.array(deletedVisitSchema).describe('The cancelled visits; the salons were told'),
  }),
);
export type AccountDeletedResponse = z.infer<typeof accountDeletedSchema>;

export const deleteAccountSchema = z.strictObject({
  /** From the preview the client has just read. */
  revision: z.string().min(1).max(100),
  /** The code from POST /client/auth/code, when the preview says `codeRequired`. */
  code: z
    .string()
    .regex(/^\d{6}$/, 'the code has 6 digits')
    .optional(),
});
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
