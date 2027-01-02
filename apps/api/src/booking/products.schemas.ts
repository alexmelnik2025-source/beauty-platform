import { z } from 'zod';
import { CURRENCIES } from '../common/currency';
import { responseSchema } from '../common/openapi';
import { CSV_LOCALES } from '../reports/visits-csv';
import { handOverSchema, saleStaffFields } from './sale-staff';

const money = (what: string) =>
  z.number().int().describe(`${what}, in hundredths of the salon currency`);

// ── Requests ─────────────────────────────────────────────

/**
 * Task 520: "Kod kreskowy" — the code printed under the bars (EAN-13, EAN-8, UPC or the shop's
 * own): 3–32 letters, digits or "-", spaces dropped (a scanner or a person may add them), kept in
 * capital letters so the same code is always found.
 */
const barcode = z
  .string()
  .transform((value) => value.replace(/\s+/g, '').toUpperCase())
  .pipe(
    z
      .string()
      .min(3)
      .max(32)
      .regex(/^[0-9A-Z-]+$/),
  );

export const setUsedProductSchema = z.strictObject({ used: z.boolean() });

/** Task 394: a product of the salon's list. */
export const createProductSchema = z.object({
  name: z.string().trim().min(1).max(80),
  priceGrosze: z.number().int().min(0).max(10_000_000),
  /** Task 429: pieces in stock; null (or left out) = the salon does not count them. */
  stockQuantity: z.number().int().min(0).max(100_000).nullable().optional(),
  /** Task 433: "Kończy się" at this many pieces or fewer; null (or left out) = no warning. */
  lowStockAt: z.number().int().min(0).max(100_000).nullable().optional(),
  /**
   * Task 448: "Cena zakupu" — what the salon pays for one, without VAT when the salon pays VAT
   * (`productVatPercent` of the list); null (or left out) = not written.
   */
  purchasePriceGrosze: z.number().int().min(0).max(10_000_000).nullable().optional(),
  /** Task 462: "Dostawca" — whom the salon orders it from; null (or left out) = not written. */
  supplier: z.string().trim().min(1).max(80).nullable().optional(),
  /** Task 520: "Kod kreskowy"; null (or left out) = not written. */
  barcode: barcode.nullable().optional(),
  /**
   * Task Q3: the card of this product in the platform catalogue ("Sklep"); the product is then
   * the salon's offer of it. null (or left out) = not in the catalogue.
   */
  catalogProductId: z.uuid().nullable().optional(),
  /** Task Q3: "Produkty salonu" — shown to clients on the salon's booking page. */
  inSalonShop: z.boolean().optional(),
  /** Task Q3: "Sprzedawaj też online w Sklepie" — needs a catalogue card and inSalonShop. */
  inMarketplace: z.boolean().optional(),
});

export const updateProductSchema = z
  .object({
    name: createProductSchema.shape.name,
    priceGrosze: createProductSchema.shape.priceGrosze,
    stockQuantity: z.number().int().min(0).max(100_000).nullable(),
    expectedStockQuantity: createProductSchema.shape.stockQuantity
      .unwrap()
      .describe(
        'Stock seen before editing, including null for uncounted. Omit only for legacy writes.',
      ),
    baseStockMode: z
      .enum(['manual', 'base'])
      .describe('Confirm a manual stock change or resume Base stock updates on the next sync.'),
    lowStockAt: z.number().int().min(0).max(100_000).nullable(),
    purchasePriceGrosze: z.number().int().min(0).max(10_000_000).nullable(),
    supplier: z.string().trim().min(1).max(80).nullable(),
    barcode: barcode.nullable(),
    active: z.boolean(),
    catalogProductId: z.uuid().nullable(),
    inSalonShop: z.boolean(),
    inMarketplace: z.boolean(),
  })
  .partial()
  .refine(
    (value) => value.expectedStockQuantity === undefined || value.stockQuantity !== undefined,
    'Expected stock requires a stock edit',
  )
  .refine(
    (value) => value.baseStockMode !== 'manual' || value.expectedStockQuantity !== undefined,
    'Manual mode requires a checked stock edit',
  )
  .refine(
    (value) => value.baseStockMode !== 'base' || value.stockQuantity === undefined,
    'Resume Base without setting stock',
  );

/** Task 394: a product sold at the visit; the price is the product's at this moment. */
export const addProductSaleSchema = z.object({
  ...handOverSchema.shape,
  productId: z.uuid(),
  quantity: z.number().int().min(1).max(99).default(1),
});

/** Task 438: "Dostawa" — pieces that arrived from the supplier, added to what is in stock. */
export const restockProductSchema = z.object({
  quantity: z.number().int().min(1).max(100_000),
});

/** Task 443: "Odpis" — pieces used in the salon, damaged or lost, taken from what is in stock. */
export const writeOffProductSchema = z.object({
  quantity: z.number().int().min(1).max(100_000),
  /** Why, in the salon's own words ("zużyte w salonie", "uszkodzone"); shown in "Historia magazynu". */
  note: z.string().trim().max(120).optional(),
});

/** Task 456: "Inwentaryzacja" — the pieces counted on the shelf, for one or many products at once. */
export const stocktakeSchema = z.object({
  counts: z
    .array(
      z.object({
        productId: z.uuid(),
        quantity: z.number().int().min(0).max(100_000),
        expectedQuantity: z
          .number()
          .int()
          .min(0)
          .max(100_000)
          .nullable()
          .optional()
          .describe('Stock when counting began. Null means untracked. Omit to skip this check.'),
      }),
    )
    .min(1)
    .max(500)
    .refine((counts) => new Set(counts.map((c) => c.productId)).size === counts.length, {
      message: 'Each product only once',
    }),
});

/**
 * Task 475: "Przyjmij dostawę" — the pieces that arrived from the supplier for many products at
 * once (the whole order), each added to what is in stock.
 */
const deliveryMoney = z.number().int().min(0).max(10_000_000);
export const deliverySchema = z
  .object({
    items: z
      .array(
        z.object({
          productId: z.uuid(),
          quantity: z.number().int().min(1).max(100_000),
          // N72: everything below may be left out.
          unitPriceGrosze: deliveryMoney
            .nullable()
            .optional()
            .describe('One piece as on the invoice, without VAT, in `currency`'),
          lotCode: z.string().trim().min(1).max(80).nullable().optional(),
          expiresOn: z.iso.date().nullable().optional(),
        }),
      )
      .min(1)
      .max(500)
      .refine((items) => new Set(items.map((c) => c.productId)).size === items.length, {
        message: 'Each product only once',
      }),
    orderId: z
      .uuid()
      .optional()
      .describe('N75: the order it came from: these pieces are no longer on the way'),
    supplier: z.string().trim().min(1).max(80).nullable().optional(),
    currency: z
      .enum(CURRENCIES)
      .optional()
      .describe('Of the prices and the transport; left out = the salon’s own'),
    exchangeRate: z
      .number()
      .min(0.000001)
      .max(1_000_000)
      .optional()
      .describe('The salon’s currency for one unit of `currency`, as written that day'),
    shippingGrosze: deliveryMoney
      .nullable()
      .optional()
      .describe('The transport of the whole delivery, shared by the pieces that have a price'),
  })
  .refine((d) => !d.shippingGrosze || d.items.some((i) => i.unitPriceGrosze != null), {
    path: ['shippingGrosze'],
    message: 'The transport needs at least one price',
  });

/** Task 436: the language of the stock CSV's columns. */
export const stockCsvQuerySchema = z.object({
  locale: z.enum(CSV_LOCALES).default('pl'),
  /** Task 462: only the products of this supplier (the name as written, any letter case). */
  supplier: z.string().trim().min(1).max(80).optional(),
  /** Task 469: only the products to order ("Do zamówienia"). */
  toOrder: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

export type StockCsvQuery = z.infer<typeof stockCsvQuerySchema>;
export type StocktakeInput = z.infer<typeof stocktakeSchema>;
export type DeliveryInput = z.infer<typeof deliverySchema>;
export type RestockProductInput = z.infer<typeof restockProductSchema>;
export type WriteOffProductInput = z.infer<typeof writeOffProductSchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type AddProductSaleInput = z.infer<typeof addProductSaleSchema>;

// ── Responses ────────────────────────────────────────────

/** Shared by every answer that shows the salon's products or its shop settings. */
export const clientShopFlag = z
  .boolean()
  .optional()
  .describe(
    'false = the shop for clients (the salon page, bookings, pickup, delivery) and the Market do not work in the salon’s country yet; selling at the salon works. Left out where they do',
  );

export const productShape = z.strictObject({
  status: z.enum(['draft', 'active']).optional(),
  canPublishToMarket: z.boolean().optional(),
  baseStockMode: z
    .enum(['manual', 'base'])
    .optional()
    .describe('Stock source for Base products in the shop manager’s product list'),
  variantLabel: z.string().nullable().optional(),
  sku: z.string().nullable().optional(),
  weightGrams: z.number().int().nullable().optional(),
  compareAtPriceGrosze: z.number().int().nullable().optional(),
  courier: z.boolean().nullable().optional(),
  id: z.string(),
  name: z.string(),
  priceGrosze: money('Price of one'),
  active: z.boolean().describe('false = no longer sold; kept for the history of sales'),
  stockQuantity: z
    .number()
    .int()
    .nullable()
    .describe('Pieces in stock (task 429); null = the salon does not count them'),
  lowStockAt: z
    .number()
    .int()
    .nullable()
    .describe(
      '"Kończy się" at this many pieces or fewer (task 433); null = the product has no level of its own',
    ),
  effectiveLowStockAt: z
    .number()
    .int()
    .nullable()
    .describe(
      'The level in use: the product’s own lowStockAt, or else the one of the salon; null = no warning. Read only',
    ),
  lowStock: z
    .boolean()
    .describe(
      'The salon counts the pieces and there are effectiveLowStockAt or fewer left (task 433)',
    ),
  purchasePriceGrosze: z
    .number()
    .int()
    .nullable()
    .describe(
      '"Cena zakupu" — what the salon pays for one, without VAT when the salon pays VAT (task 448); null = not written, and always null for a specialist',
    ),
  supplier: z
    .string()
    .nullable()
    .describe('"Dostawca" — whom the salon orders it from (task 462); null = not written'),
  barcode: z
    .string()
    .nullable()
    .describe(
      '"Kod kreskowy" — the code on the package, capital letters (task 520); null = not written',
    ),
  catalogProductId: z
    .string()
    .nullable()
    .describe(
      'Task Q3: the card of this product in the platform catalogue ("Sklep"); null = not in the catalogue',
    ),
  inSalonShop: z
    .boolean()
    .describe('Task Q3: "Produkty salonu" — clients see it on the salon’s booking page'),
  inMarketplace: z
    .boolean()
    .describe(
      'Task Q3: "Sprzedawaj też online w Sklepie" — every client of the platform sees it in the "Sklep" tab',
    ),
});

export const productListSchema = responseSchema(
  'ProductList',
  z.strictObject({
    clientShop: clientShopFlag,
    products: z.array(productShape).describe('The salon’s products, sold ones first, then by name'),
    productVatPercent: z
      .number()
      .nullable()
      .optional()
      .describe(
        'Today’s VAT rate inside the prices of products, to count a purchase price and the margin without VAT; null = the salon does not pay VAT (or has not said so); left out for whoever does not see purchase prices',
      ),
    sold30Days: z
      .array(
        z.strictObject({
          productId: z.string(),
          quantity: z.number().int().describe('Pieces sold'),
        }),
      )
      .describe(
        'Task 461: pieces sold at the visits of the last 30 days, by product (for "Starczy na ~N dni"); products without sales are left out',
      ),
    inWork30Days: z
      .array(
        z.strictObject({
          productId: z.string(),
          quantity: z.number().int().describe('Pieces taken for work'),
        }),
      )
      .optional()
      .describe(
        'N70 "W pracy": pieces taken for work in the last 30 days and not taken back, by product; products with none are left out',
      ),
    reserved: z
      .array(
        z.strictObject({
          productId: z.string(),
          quantity: z.number().int().describe('Pieces waiting for clients'),
        }),
      )
      .describe(
        'Pieces clients put aside for visits that still count (confirmed or came), by product — the same pieces the reservations keep from others; products with none are left out',
      ),
  }),
);

export const productSchema = responseSchema('Product', productShape);

export const visitProductSalesSchema = responseSchema(
  'VisitProductSales',
  z.strictObject({
    usedProductIds: z.array(z.uuid()).optional(),
    sales: z.array(
      z.strictObject({
        id: z.string(),
        ...saleStaffFields,
        productId: z.string().nullable().describe('null when the product was removed later'),
        name: z.string().describe('The name at the time of the sale'),
        quantity: z.number().int(),
        unitPriceGrosze: money('Price of one at the time of the sale'),
        totalGrosze: money('quantity × price'),
      }),
    ),
    totalGrosze: money('All products of the visit; not part of the visit price'),
  }),
);

export const STOCK_MOVEMENT_KINDS = [
  'sale',
  'sale_removed',
  'delivery',
  'correction',
  'write_off',
  'stocktake',
  'internal_use',
  'internal_use_removed',
] as const;

export const stockHistorySchema = responseSchema(
  'StockHistory',
  z.strictObject({
    movements: z
      .array(
        z.strictObject({
          id: z.string(),
          kind: z
            .enum(STOCK_MOVEMENT_KINDS)
            .describe(
              'sale — sold at a visit; sale_removed — a sale removed, pieces back; delivery — "Dostawa"; correction — the number written by hand; write_off — "Odpis" (task 443); stocktake — "Inwentaryzacja", the pieces counted on the shelf (task 456); internal_use — "Do pracy", pieces taken for work; internal_use_removed — taken back (N70)',
            ),
          change: z.number().int().describe('Pieces added (+) or taken (−)'),
          quantityAfter: z
            .number()
            .int()
            .nullable()
            .describe('Pieces in stock after the change; null = the salon stopped counting'),
          at: z.iso.datetime(),
          date: z.string().describe('The day in the salon’s own time, YYYY-MM-DD'),
          time: z.string().describe('The time in the salon’s own time, HH:MM'),
          byName: z.string().nullable().describe('Who did it; null when unknown'),
          note: z.string().nullable().describe('Why — for a write-off (task 443); otherwise null'),
          internalUse: z
            .strictObject({
              id: z.string(),
              staffName: z.string().nullable().describe('For whom; null = for everybody'),
              cancelled: z.boolean(),
            })
            .optional()
            .describe('"Do pracy" (N70): only at internal_use; its id undoes it'),
        }),
      )
      .describe('Newest first, at most 100'),
  }),
);

export const stocktakeResultSchema = responseSchema(
  'Stocktake',
  z.strictObject({
    changed: z.number().int().describe('Products whose number in stock changed'),
    missingPieces: z
      .number()
      .int()
      .describe(
        'Pieces fewer on the shelf than the salon had written (only products already counted)',
      ),
    extraPieces: z
      .number()
      .int()
      .describe(
        'Pieces more on the shelf than the salon had written (only products already counted)',
      ),
    products: z
      .array(productShape)
      .describe('The salon’s products after the count, as in the list'),
  }),
);

export const stocktakeConflictSchema = responseSchema(
  'StocktakeConflict',
  z.strictObject({
    error: z.strictObject({
      code: z.string(),
      message: z.string(),
      requestId: z.string().optional(),
    }),
    changedProducts: z
      .array(
        z.strictObject({
          productId: z.uuid(),
          expectedQuantity: z.number().int().nullable(),
          currentQuantity: z.number().int().nullable(),
        }),
      )
      .optional()
      .describe('Present on STOCK_CHANGED, absent while a retry is in progress'),
  }),
);

/** Task 475: what "Przyjmij dostawę" added, and the list after it. */
export const deliveryResultSchema = responseSchema(
  'StockDelivery',
  z.strictObject({
    products: z.number().int().describe('Products that got pieces'),
    pieces: z.number().int().describe('Pieces added in all'),
    list: z.array(productShape).describe('The salon’s products after the delivery, as in the list'),
  }),
);

/** N72: what the product cost in its deliveries, newest first. */
export const purchasePricesSchema = responseSchema(
  'PurchasePrices',
  z.strictObject({
    currency: z.string().describe('The salon’s currency, of `unitCostGrosze`'),
    prices: z.array(
      z.strictObject({
        id: z.string(),
        at: z.iso.datetime(),
        date: z.string().describe('The day in the salon’s own time, YYYY-MM-DD'),
        supplier: z.string().nullable(),
        quantity: z.number().int(),
        unitPriceGrosze: z.number().int().describe('As on the invoice, in `priceCurrency`'),
        priceCurrency: z.string(),
        exchangeRate: z.number().nullable(),
        unitCostGrosze: z
          .number()
          .int()
          .describe('One piece with its part of the transport, in the salon’s currency'),
        changePercent: z
          .number()
          .nullable()
          .describe('Against the delivery before; null for the first one'),
      }),
    ),
  }),
);

export type PurchasePricesResponse = z.infer<typeof purchasePricesSchema>;
export type StocktakeResponse = z.infer<typeof stocktakeResultSchema>;
export type DeliveryResponse = z.infer<typeof deliveryResultSchema>;
export type StockHistoryResponse = z.infer<typeof stockHistorySchema>;
export type ProductListResponse = z.infer<typeof productListSchema>;
export type ProductResponse = z.infer<typeof productSchema>;
export type VisitProductSalesResponse = z.infer<typeof visitProductSalesSchema>;
