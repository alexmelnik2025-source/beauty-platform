import { z } from 'zod';
import { responseSchema } from '../common/openapi';

const text = z.string().trim().min(1).max(1000);
const language = z.string().regex(/^[a-z]{2}$/);
const dossier = z.strictObject({
  formulaVersion: text,
  inci: z.string().trim().min(1).max(8000),
  responsiblePersonEU: text,
  cpnp: z.union([
    z.strictObject({ applicable: z.literal(true), reference: text }),
    z.strictObject({ applicable: z.literal(false), reason: text }),
  ]),
  labelVersion: text,
  physicalLabelEvidence: text,
  packagingLanguages: z.array(language).min(1).max(40),
  mandatory: z.strictObject({
    language,
    purpose: text,
    nominalContent: text,
    instructions: text,
    warnings: text,
    durability: text,
  }),
  documents: z.array(text).min(1).max(30),
  packaging: text,
  epr: text,
  transportRestrictions: text,
});

export const submitCosmetic = z.strictObject({
  lotId: z.uuid().toLowerCase(),
  country: z.string().regex(/^[A-Z]{2}$/),
  version: z.number().int().nonnegative().describe('Zero for a first submission'),
  dossier,
});

export const cosmeticResponse = responseSchema(
  'CosmeticCompliance',
  submitCosmetic.extend({
    id: z.uuid(),
    sellerId: z.uuid(),
    productId: z.uuid(),
    variantId: z.uuid(),
    barcode: z.string().nullable(),
    variantLabel: z.string().nullable(),
    settingsVersion: z.number().int(),
    manufacturer: z.string(),
    lotCode: z.string(),
    expiresOn: z.iso.date().nullable(),
    paoMonths: z.number().int().nullable(),
    status: z.enum(['pending', 'approved', 'rejected', 'expired', 'invalid']),
    labelChecked: z.boolean(),
    validUntil: z.iso.datetime().nullable(),
  }),
);

export const reviewCosmetic = z.discriminatedUnion('status', [
  z.strictObject({
    version: z.number().int().positive(),
    status: z.literal('approved'),
    labelChecked: z.literal(true),
    validUntil: z.iso.datetime({ offset: true }),
  }),
  z.strictObject({ version: z.number().int().positive(), status: z.literal('rejected') }),
]);

export type Submission = z.infer<typeof submitCosmetic>;
export type Review = z.infer<typeof reviewCosmetic>;
