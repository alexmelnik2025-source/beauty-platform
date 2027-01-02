import { z } from 'zod';
import { localeSchema } from '../common/enums.schemas';
import { responseSchema } from '../common/openapi';

export const clientPersonSchema = responseSchema(
  'ClientPerson',
  z.strictObject({
    id: z.string(),
    email: z.string(),
    locale: localeSchema,
    receiveVisitSummary: z
      .boolean()
      .describe(
        '«Czym Cię stylizowaliśmy»: false = the client turned off the list of products used at a visit (email and push)',
      ),
    birthday: z
      .string()
      .nullable()
      .describe(
        '"Mój dzień urodzin": the day and month the client typed ("MM-DD", no year); null = not given',
      ),
  }),
);
export type PersonResponse = z.infer<typeof clientPersonSchema>;

/** Owner 02.01.2027: the app is signed in by the code that finished the booking. */
export const clientAppSessionSchema = responseSchema(
  'ClientAppSession',
  z.strictObject({
    token: z
      .string()
      .describe('Keep it in the Keychain/Keystore and send as `Authorization: Bearer`'),
    expiresAt: z.string(),
    person: clientPersonSchema,
  }),
);
export type ClientAppSessionResponse = z.infer<typeof clientAppSessionSchema>;
