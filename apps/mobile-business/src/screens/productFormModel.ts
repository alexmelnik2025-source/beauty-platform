import type { ProductFormBody } from '../api';
import { parseTip, tipInput } from '../tip';
import { parseStock } from '../stock';
import { parseBarcode } from '../barcode';

export const categories = [
  'hair_care',
  'styling',
  'beard',
  'skin_care',
  'tools',
  'accessories',
  'gifts',
  'other',
] as const;
export type Variant = ProductFormBody['variants'][number];
const amount = (n?: number | null) => (n == null ? '' : n === 0 ? '0' : tipInput(n));
const numberText = (n?: number | null) => (n == null ? '' : String(n));
export const variantFields = (v?: Variant) => ({
  label: v?.label ?? '',
  price: amount(v?.priceGrosze),
  cost: amount(v?.purchasePriceGrosze),
  /** The typed cost includes VAT; what is saved never does. */
  costHasVat: false,
  stock: numberText(v?.stockQuantity),
  sku: v?.sku ?? '',
  ean: v?.ean ?? '',
  photoId: v?.photoId ?? null,
});
export const productFields = (d?: ProductFormBody) => ({
  draftId: d?.draftId,
  catalogProductId: d?.catalogProductId ?? null,
  name: d?.name ?? '',
  brand: d?.brand ?? '',
  productType: d?.productType ?? '',
  description: d?.description ?? '',
  category: d?.category ?? 'other',
  photoIds: d?.photoIds ?? [],
  price: amount(d?.priceGrosze),
  compare: amount(d?.compareAtPriceGrosze),
  cost: amount(d?.purchasePriceGrosze),
  costHasVat: false,
  variants: d?.variants ?? [],
  track: d
    ? d.stockQuantity != null || (d.variants ?? []).some((v) => v.stockQuantity != null)
    : true,
  stock: numberText(d?.stockQuantity),
  barcode: d?.barcode ?? d?.ean ?? '',
  low: numberText(d?.lowStockAt),
  supplier: d?.supplier ?? '',
  online: d?.inSalonShop ?? true,
  market: d?.inMarketplace ?? false,
  courier: d?.courier ?? false,
  weight: numberText(d?.weightGrams),
});
export type Fields = ReturnType<typeof productFields>;
export type VariantFields = ReturnType<typeof variantFields>;
export function hasVatRate(vat: number | null | undefined): vat is number {
  return typeof vat === 'number' && vat > 0 && vat <= 100 && Number.isInteger(vat * 10);
}

/** Rounded as the server rounds it: 150.00 at 23% has 28.05 of VAT in it. */
export function withoutVat(grosze: number, percent: number | null | undefined) {
  if (!hasVatRate(percent)) return grosze;
  const permille = percent * 10;
  return grosze - Math.round((grosze * permille) / (1000 + permille));
}
/**
 * The purchase price to save, always counted from the typed text: "" is null (not written), a
 * wrong amount undefined. `vat` is the salon's rate for products; null when it does not pay VAT.
 */
export function purchaseNet(cost: string, hasVat: boolean, vat: number | null | undefined) {
  if (!cost.trim()) return null;
  const typed = parseTip(cost);
  if (typed === null) return undefined;
  return hasVat ? withoutVat(typed, vat) : typed;
}
/** What is left of the sale price without VAT after the purchase price without VAT. */
export function margin(price: string, cost: string, vat: number | null = null, hasVat = false) {
  const sale = withoutVat(parseTip(price) ?? 0, vat),
    purchase = purchaseNet(cost, hasVat, vat);
  if (!sale || purchase == null) return null;
  return { value: sale - purchase, percent: Math.round(((sale - purchase) * 100) / sale) };
}
export const eanPattern = /^(?:\d{8}|\d{12,14})$/;
export function validScan(code: string) {
  return (
    eanPattern.test(code) &&
    !/^0+$/.test(code) &&
    [...code].reverse().reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0) % 10 ===
      0
  );
}
export function serialize(
  f: Fields,
  status: ProductFormBody['status'],
  vat: number | null = null,
): ProductFormBody {
  const barcode = parseBarcode(f.barcode) ?? null;
  return {
    status,
    draftId: f.draftId,
    catalogProductId: f.catalogProductId,
    name: f.name.trim(),
    brand: f.brand.trim() || null,
    description: f.description.trim() || null,
    productType: f.productType.trim() || null,
    category: f.category,
    photoIds: f.catalogProductId ? [] : f.photoIds,
    priceGrosze: f.price.trim() ? parseTip(f.price) : null,
    compareAtPriceGrosze: f.compare.trim() ? parseTip(f.compare) : null,
    purchasePriceGrosze: purchaseNet(f.cost, f.costHasVat, vat) ?? null,
    variants: f.variants.map((v) => ({
      ...v,
      stockQuantity: f.track ? (v.stockQuantity ?? 0) : null,
    })),
    stockQuantity: f.track && !f.variants.length ? (parseStock(f.stock) ?? 0) : null,
    lowStockAt: f.track ? parseStock(f.low) : null,
    supplier: f.supplier.trim() || null,
    barcode,
    ean: barcode && eanPattern.test(barcode) ? barcode : null,
    inSalonShop: f.online,
    inMarketplace: f.online && f.market,
    courier: f.courier,
    weightGrams: f.courier && f.weight ? Number(f.weight) : null,
  };
}

// An empty result points to the product field. Without an index the server
// only identifies a stock barcode conflict, so list all possible sizes.
export function conflictingCodes(
  body: ProductFormBody,
  code: 'EAN_TAKEN' | 'BARCODE_TAKEN',
  details: { path: string }[],
) {
  for (const { path } of details) {
    const index = /^variants(?:\.|\[)(\d+)/.exec(path)?.[1];
    if (index !== undefined) {
      const ean = body.variants[Number(index)]?.ean;
      if (ean) return [ean];
    }
  }
  if (code === 'EAN_TAKEN' && body.ean) return [];
  return body.variants.flatMap((row) => (row.ean ? [row.ean] : []));
}
