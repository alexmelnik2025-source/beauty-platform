import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import { productShape } from './products.schemas';

/** N70: "Do pracy" — pieces taken from the shelf for work. */
export const internalUseSchema = z.strictObject({
  quantity: z.number().int().min(1).max(100_000),
  /** The specialist who gets them; null (or left out) = for everybody. */
  staffId: z.uuid().nullable().optional(),
});

export const internalUseQuerySchema = z.object({
  month: z
    .string()
    .regex(/^20\d{2}-(0[1-9]|1[0-2])$/)
    .optional()
    .describe('YYYY-MM in the salon’s own time; left out = the current month'),
});

const use = z.strictObject({
  id: z.string(),
  productId: z.string().nullable().describe('null when the product was removed later'),
  name: z.string().describe('The name at that time'),
  quantity: z.number().int(),
  staffId: z.string().nullable().describe('For whom; null = for everybody'),
  staffName: z.string().nullable(),
  costGrosze: z
    .number()
    .int()
    .nullable()
    .describe('quantity × the purchase price of that day; null = it was not written then'),
  currency: z.string().nullable(),
  at: z.iso.datetime(),
  date: z.string().describe('The day in the salon’s own time, YYYY-MM-DD'),
  time: z.string().describe('HH:MM in the salon’s own time'),
  byName: z.string().nullable().describe('Who took them; null when unknown'),
  cancelledAt: z.iso.datetime().nullable().describe('When it was undone; null = it stands'),
});

export const internalUseResultSchema = responseSchema(
  'InternalUseResult',
  z.strictObject({ use, product: productShape.describe('The product after the change') }),
);

export const internalUsesSchema = responseSchema(
  'InternalUses',
  z.strictObject({
    month: z.string().describe('YYYY-MM'),
    currency: z.string().nullable().describe('The currency of `costGrosze`'),
    costGrosze: z
      .number()
      .int()
      .describe(
        'Cost of materials of the month: every piece once, on the day it was taken for work. Undone in the same month it disappears; undone later it lowers the month it was undone in',
      ),
    piecesWithoutCost: z
      .number()
      .int()
      .describe('Pieces that stand, but had no purchase price (or one in another currency)'),
    uses: z.array(use).describe('Taken or undone in the month, newest first'),
  }),
);

export type InternalUseInput = z.infer<typeof internalUseSchema>;
export type InternalUseResult = z.infer<typeof internalUseResultSchema>;
export type InternalUsesResponse = z.infer<typeof internalUsesSchema>;
