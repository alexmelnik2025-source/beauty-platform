import { z } from 'zod';

/** How every answer gives the salon's colour. Optional only for apps that meet an older server. */
export const brandColorField = z
  .string()
  .nullable()
  .optional()
  .describe('The salon’s brand colour, "#A72B61"; null = none (black). Always sent');
