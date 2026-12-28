import { ApiError } from './api';

/**
 * Task 522: "Kod kreskowy" — the code printed under the bars of a product's package. Like the
 * server: spaces dropped (a scanner or a person may add them), capital letters, 3–32 letters,
 * digits or "-". Numeric EAN-8, UPC-A and EAN-13 codes also carry a check digit.
 */

/** "" → null (not written), " 590 123 " → "590123"; a wrong code → undefined. */
export function parseBarcode(value: string): string | null | undefined {
  const code = value.replace(/\s+/g, '').toUpperCase();
  if (code === '') return null;
  if (!/^[0-9A-Z-]{3,32}$/.test(code)) return undefined;
  if (/^(?:\d{8}|\d{12,13})$/.test(code)) {
    // From the check digit on the right, weights alternate between 1 and 3.
    let sum = 0;
    let weight = 1;
    for (let i = code.length - 1; i >= 0; i--) {
      sum += Number(code[i]) * weight;
      weight = weight === 1 ? 3 : 1;
    }
    if (sum % 10 !== 0) return undefined;
  }
  return code;
}

/**
 * "Szukaj": a product matches by a piece of its name (any letter case) or of its barcode (spaces
 * ignored), so a code typed by a scanner finds the product at once. An empty search matches all.
 */
export function matchesProductSearch(
  product: { name: string; barcode: string | null },
  search: string,
): boolean {
  const text = search.trim().toLocaleLowerCase();
  if (text === '') return true;
  if (typeof product.name === 'string' && product.name.toLocaleLowerCase().includes(text))
    return true;
  const code = search.replace(/\s+/g, '').toUpperCase();
  if (typeof product.barcode !== 'string' || !product.barcode) return false;
  if (code.length <= 32 && product.barcode.includes(code)) return true;
  // A grouped numeric search can find a plain barcode. Keep custom SKU hyphens literal.
  return (
    /^\d+$/.test(product.barcode) &&
    /^\d+(?:-\d+)+$/.test(code) &&
    product.barcode.includes(code.replace(/-/g, ''))
  );
}

/** Another product of the salon already has this code (409 BARCODE_TAKEN). */
export const isBarcodeTaken = (error: unknown): boolean =>
  error instanceof ApiError && error.code === 'BARCODE_TAKEN';
