import { z } from 'zod';
import { responseSchema } from '../../common/openapi';
import { STOCK_MOVEMENT_KINDS } from '../../booking/products.schemas';

export const stockMasterSchema = z.object({ master: z.enum(['base', 'vibni']) });

const pieces = z.number().int().min(-1_000_000).max(1_000_000);

/** The counts the person saw, so a choice never falls on other numbers. */
export const resolveGapSchema = z.object({
  use: z.enum(['base', 'vibni']),
  vibni: pieces,
  base: pieces,
});

export type StockMasterInput = z.infer<typeof stockMasterSchema>;
export type ResolveGapInput = z.infer<typeof resolveGapSchema>;

export const baseStockSchema = responseSchema(
  'BaseStock',
  z.strictObject({
    master: z
      .enum(['base', 'vibni'])
      .describe('"Kto liczy towar": whose count wins when they differ'),
    sending: z
      .boolean()
      .describe('false = nothing is sent to Base yet, the queue only shows what would be'),
    waiting: z.number().int().describe('Movements Base does not know yet'),
    queue: z
      .array(
        z.strictObject({
          id: z.string(),
          productId: z.string(),
          name: z.string(),
          kind: z.enum(STOCK_MOVEMENT_KINDS),
          change: z.number().int(),
          at: z.iso.datetime(),
          status: z
            .enum(['waiting', 'sent', 'inBase'])
            .describe('inBase = the count of Base already had it, nothing was sent'),
          attempts: z.number().int(),
          baseBefore: z
            .number()
            .int()
            .nullable()
            .describe('What Base said at the last renewal; null = not compared yet'),
          target: z.number().int().nullable().describe('What Base is to have afterwards'),
        }),
      )
      .describe('At most 50 that wait and the last 10 that are done, newest first'),
    differences: z
      .array(
        z.strictObject({
          productId: z.string(),
          name: z.string(),
          vibni: z.number().int().describe('On the shelf by the salon'),
          base: z
            .number()
            .int()
            .describe('On the shelf by Base, with what it does not know yet counted in'),
          checkedAt: z.iso.datetime(),
        }),
      )
      .describe('"Nie zgadza się": nothing changes until a person chooses'),
  }),
);
export type BaseStockResponse = z.infer<typeof baseStockSchema>;
