import { z } from 'zod';
import { clientShopFlag, createProductSchema } from '../booking/products.schemas';
import { responseSchema } from '../common/openapi';
import { createCatalogProductSchema } from './shop.schemas';

const stock = createProductSchema.shape;
const variant = z.strictObject({
  label: z.string().trim().min(1).max(40),
  priceGrosze: stock.priceGrosze,
  purchasePriceGrosze: stock.purchasePriceGrosze,
  stockQuantity: stock.stockQuantity,
  sku: z.string().trim().min(1).max(64).nullable().optional(),
  ean: createCatalogProductSchema.shape.ean,
  photoId: z.uuid().nullable().optional(),
});

export const productFormSchema = createCatalogProductSchema
  .extend({
    draftId: z.uuid().optional(),
    draftVersion: z.iso.datetime().optional(),
    status: z.enum(['draft', 'active']),
    catalogProductId: stock.catalogProductId,
    photoIds: z.array(z.uuid()).max(6).default([]),
    priceGrosze: stock.priceGrosze.nullable().optional(),
    compareAtPriceGrosze: stock.priceGrosze.nullable().optional(),
    purchasePriceGrosze: stock.purchasePriceGrosze,
    stockQuantity: stock.stockQuantity,
    barcode: stock.barcode,
    lowStockAt: stock.lowStockAt,
    supplier: stock.supplier,
    inSalonShop: z.boolean().default(false),
    inMarketplace: z.boolean().default(false),
    courier: z.boolean().default(false),
    weightGrams: z.number().int().positive().max(1000000).nullable().optional(),
    variants: z.array(variant).max(100).default([]),
  })
  .refine(
    (form) => form.status === 'draft' || form.priceGrosze != null || form.variants.length > 0,
    { path: ['priceGrosze'] },
  )
  .refine((form) => !form.courier || form.status === 'draft' || form.weightGrams != null, {
    path: ['weightGrams'],
  })
  .refine((form) => new Set(form.photoIds).size === form.photoIds.length, { path: ['photoIds'] })
  .refine(
    (form) =>
      new Set(form.variants.map((v) => v.label.toLowerCase())).size === form.variants.length,
    { path: ['variants'] },
  );

export type ProductFormInput = z.infer<typeof productFormSchema>;
export const savedFormSchema = responseSchema(
  'SavedProductForm',
  z.strictObject({
    status: z.enum(['draft', 'active', 'pending']),
    ids: z.array(z.uuid()),
  }),
);
export const stagedPhotoSchema = responseSchema(
  'StagedProductPhoto',
  z.strictObject({ id: z.uuid(), uri: z.string() }),
);
export const productFormSettingsSchema = responseSchema(
  'ProductFormSettings',
  z.strictObject({
    clientShop: clientShopFlag,
    marketVerified: z.boolean(),
    shipping: z.boolean(),
    drafts: z.array(productFormSchema),
  }),
);
