/** N74: counting pieces with the camera. No React Native here — tested in Vitest. */

import { parseDelivery } from './stock';

/** A camera reads the code in front of it many times a second. That is still one piece. */
const SAME_PIECE_MS = 1500;

/** True once for every piece: the same code counts again after it has left the picture. */
export function createScanGate(now: () => number = Date.now) {
  let last = { code: '', at: -Infinity };
  return (code: string): boolean => {
    const at = now();
    const same = last.code === code && at - last.at < SAME_PIECE_MS;
    last = { code, at };
    return !same;
  };
}

/** A phone may read the 12 digits of a UPC code as 13 digits with a zero in front. */
export function byCode<T extends { barcode?: string | null }>(
  products: readonly T[],
  code: string,
): T | undefined {
  const plain = (value: string) => (/^\d+$/.test(value) ? value.padStart(14, '0') : value);
  return (
    products.find((product) => product.barcode === code) ??
    products.find((product) => !!product.barcode && plain(product.barcode) === plain(code))
  );
}

/** What is typed or scanned in "Przyjmij dostawę" and not sent yet. */
export interface DeliveryDraft {
  supplier: string;
  pieces: Record<string, string>;
  /** Counted with the camera: only what is scanned or typed arrives, no suggested numbers. */
  scanned?: boolean;
  /** N75: the order these pieces come from; what is missing stays on the way. */
  orderId?: string;
}

/** One piece more. The first scan starts from one, not from the suggested number. */
export function scannedDelivery(
  current: DeliveryDraft,
  product: { id: string; supplier: string | null },
): DeliveryDraft & { scanned: true } {
  const count = (parseDelivery(current.pieces[product.id] ?? '') ?? 0) + 1;
  const listed =
    !current.supplier ||
    product.supplier?.toLocaleLowerCase() === current.supplier.toLocaleLowerCase();
  return {
    ...current,
    // A product of another supplier came in the same box: it has to be seen.
    supplier: listed ? current.supplier : '',
    pieces: { ...current.pieces, [product.id]: String(count) },
    scanned: true,
  };
}

/** What was counted on the shelf, and the stock at that moment. */
export interface CountEntry {
  value: string;
  before: number | null;
  /** When the counting of this product started. */
  at?: string;
  /** Pieces sold (−) or received (+) since, already in `value`. */
  during?: number;
}

/** The longest history the server sends. */
const HISTORY = 100;

/**
 * A piece sold while the salon counts is taken off the count, so nobody counts again. Null: that
 * cannot be told for sure, and the person looks at the shelf once more.
 */
export function settleCount(
  entry: CountEntry,
  stock: number | null,
  movements: readonly {
    at: string;
    kind: string;
    change: number;
    quantityAfter: number | null;
  }[],
): CountEntry | null {
  const counted = /^\d+$/.test(entry.value.trim()) ? Number(entry.value) : null;
  const newest = movements[0];
  if (!entry.at || counted === null || stock === null || entry.before === null || !newest)
    return null;
  // The list and the history were read at different moments.
  if (newest.quantityAfter !== stock) return null;
  const from = Date.parse(entry.at);
  const since = movements.filter((row) => Date.parse(row.at) > from);
  if (since.length === movements.length && movements.length >= HISTORY) return null;
  // Somebody else wrote the number of pieces meanwhile.
  if (since.some((row) => row.kind === 'stocktake' || row.kind === 'correction')) return null;
  const change = since.reduce((sum, row) => sum + row.change, 0);
  const value = counted + change;
  if (value < 0) return null;
  return {
    value: String(value),
    before: stock,
    at: since.length ? newest.at : entry.at,
    during: (entry.during ?? 0) + change,
  };
}
