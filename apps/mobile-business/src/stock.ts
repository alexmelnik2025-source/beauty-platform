import {
  ApiError,
  type BusinessApi,
  type DeliveryItem,
  type Product,
  type ProductList,
} from './api';
import { fill, type Dictionary } from './i18n';

export function needsReorder(
  product: Pick<Product, 'active' | 'lowStock' | 'stockQuantity'>,
): boolean {
  return (
    product.active &&
    (product.lowStock || (product.stockQuantity != null && product.stockQuantity < 1))
  );
}

export type VisitSaleProduct = Product & { reserved: number };

// Only whole pieces can be sold or subtracted from a supplier order.
function wholeStock(quantity: number): number {
  return Number.isFinite(quantity) ? Math.max(0, Math.floor(quantity)) : 0;
}

function freeStock(stockQuantity: number, reserved: number): number {
  return wholeStock(stockQuantity - Math.max(0, reserved));
}

/** Both the button and the scanner sell one piece. Null means stock is not counted. */
export function hasSaleStock(stockQuantity: number | null, reserved = 0): boolean {
  return stockQuantity === null || freeStock(stockQuantity, reserved) >= 1;
}

export function visitSaleProducts(list: ProductList): VisitSaleProduct[] {
  if (!Array.isArray(list?.products)) return [];
  const reserved = new Map<string, number>();
  for (const row of list.reserved ?? []) {
    if (row?.quantity > 0) reserved.set(row.productId, row.quantity);
  }
  return list.products
    .filter(
      (product) => product?.active === true && typeof product.id === 'string' && product.id.trim(),
    )
    .map((product) => ({ ...product, reserved: reserved.get(product.id) ?? 0 }));
}

/** The visit picker shows free and reserved pieces separately for counted products. */
export function visitStockLabel(
  {
    stockQuantity,
    reserved,
    lowStock,
  }: Pick<VisitSaleProduct, 'stockQuantity' | 'reserved' | 'lowStock'>,
  labels: Dictionary['products'],
): string {
  if (stockQuantity === null) return '';
  const free = freeStock(stockQuantity, reserved);
  const parts: string[] = [];
  if (!wholeStock(stockQuantity)) parts.push(labels.stockNone);
  else if (free > 0) parts.push(fill(labels.stockLeft, { n: String(free) }));
  if (reserved > 0) parts.push(fill(labels.stockHeld, { n: String(reserved) }));
  if (lowStock && wholeStock(stockQuantity) > 0) parts.push(labels.lowBadge);
  return parts.join(' · ');
}

/**
 * What the sale sheet says under a name: only when free pieces are few or gone. Few is the level
 * set by the salon, or two without one. Pieces put aside for clients are never free to sell.
 */
export function saleStockNote(
  product: Pick<VisitSaleProduct, 'stockQuantity' | 'reserved' | 'effectiveLowStockAt'>,
  words: { left: string; none: string; held: string },
): string {
  if (product.stockQuantity === null) return '';
  const free = freeStock(product.stockQuantity, product.reserved);
  if (free > 0)
    return free <= (product.effectiveLowStockAt ?? 2) ? fill(words.left, { n: String(free) }) : '';
  return wholeStock(product.stockQuantity) > 0 ? words.held : words.none;
}

/**
 * Task 431: the "W magazynie" field of a product — "" → null (the salon does not count the
 * pieces), "12" → 12; anything else (letters, a negative or a too big number) → undefined.
 */
export function parseStock(value: string): number | null | undefined {
  const text = value.trim();
  if (text === '') return null;
  return /^\d{1,6}$/.test(text) && Number(text) <= 100_000 ? Number(text) : undefined;
}

/** An untouched stocktake row keeps its recorded quantity. An edited row needs a count. */
export function stocktakeCount(draft: string | undefined, recorded: number | null) {
  return draft === undefined ? recorded : (parseStock(draft) ?? undefined);
}

/** Task 477: the pieces that came in a delivery — "" → null (nothing came), "12" → 12; 0 or anything else → undefined. */
export function parseDelivery(value: string): number | null | undefined {
  const n = parseStock(value);
  return n === 0 ? undefined : n;
}

/** Supplier suggestions use free pieces. Do not edit the physical inventory. */
export function forOrder<T extends { id: string; stockQuantity: number | null }>(
  product: T,
  held: ReadonlyMap<string, number>,
) {
  const reserved = held.get(product.id) ?? 0;
  if (!reserved || product.stockQuantity == null) return product;
  return { ...product, stockQuantity: Math.max(0, product.stockQuantity - reserved) };
}

/**
 * Task 465: the names in "Do zamówienia", grouped by supplier ("Hairgum — Pomada (Brak w
 * magazynie); bez dostawcy — Szampon (zostało 3 szt.)") so the owner sees whom to call. The
 * suppliers are matched in any letter case, in alphabetical order, the products without one last.
 * Without any supplier the list stays as before ("Pomada (…), Szampon (…)").
 */
export function toOrderNames<T extends { name: string; supplier: string | null }>(
  items: readonly T[],
  state: (item: T) => string,
  noSupplier: string,
): string {
  const line = (list: readonly T[]) => list.map((x) => `${x.name} (${state(x)})`).join(', ');
  if (items.every((x) => !x.supplier?.trim())) return line(items);
  const groups = new Map<string, { label: string; items: T[] }>();
  const without: T[] = [];
  for (const item of items) {
    const supplier = item.supplier?.trim() ?? '';
    if (supplier === '') {
      without.push(item);
      continue;
    }
    const key = supplier.toLocaleLowerCase();
    const group = groups.get(key) ?? { label: supplier, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  const parts = [...groups.values()]
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((g) => `${g.label} — ${line(g.items)}`);
  if (without.length > 0) parts.push(`${noSupplier} — ${line(without)}`);
  return parts.join('; ');
}

/**
 * Task 473: how many pieces to order — enough for the next 30 days at the pace of the last 30
 * (`sold30`), and at least one more than the "Kończy się przy" in use (the product's own number,
 * or else the salon's) so the warning goes away; never less than one. Only a suggestion: the owner
 * can change the numbers in the text before sending it.
 */
export function orderQuantity(
  item: { stockQuantity: number | null; effectiveLowStockAt: number | null },
  sold30: number,
): number {
  const stock = wholeStock(item.stockQuantity ?? 0);
  const demand = Number.isFinite(sold30) ? Math.ceil(sold30) : 0;
  const target = Math.max(demand, wholeStock(item.effectiveLowStockAt ?? 0) + 1);
  return Math.max(target - stock, 1);
}

/**
 * Task 473: "Tekst zamówienia" — the products to order as a message for the supplier, one block
 * per supplier (grouped as in "Do zamówienia", the products without one last):
 *   Zamówienie — Hairgum:
 *   - Pomada — 2 szt.
 * Without any supplier there is one block with the plain title ("Zamówienie:").
 */
export function orderText<
  T extends {
    id: string;
    name: string;
    supplier: string | null;
    stockQuantity: number | null;
    effectiveLowStockAt: number | null;
  },
>(
  items: readonly T[],
  sold30: ReadonlyMap<string, number>,
  labels: { title: string; noSupplier: string; pieces: string },
  /** N75: the numbers of the order draft instead of the suggestion. */
  chosen?: ReadonlyMap<string, number>,
): string {
  const pieces = (x: T) => chosen?.get(x.id) ?? orderQuantity(x, sold30.get(x.id) ?? 0);
  const lines = (list: readonly T[]) =>
    list.map((x) => `- ${x.name} — ${labels.pieces.replace('{n}', String(pieces(x)))}`);
  if (items.every((x) => !x.supplier?.trim())) {
    return [`${labels.title}:`, ...lines(items)].join('\n');
  }
  const groups = new Map<string, { label: string; items: T[] }>();
  const without: T[] = [];
  for (const item of items) {
    const supplier = item.supplier?.trim() ?? '';
    if (supplier === '') {
      without.push(item);
      continue;
    }
    const key = supplier.toLocaleLowerCase();
    const group = groups.get(key) ?? { label: supplier, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  const blocks = [...groups.values()]
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((g) => [`${labels.title} — ${g.label}:`, ...lines(g.items)].join('\n'));
  if (without.length > 0) {
    blocks.push([`${labels.title} — ${labels.noSupplier}:`, ...lines(without)].join('\n'));
  }
  return blocks.join('\n\n');
}

export type DeliveryLine = {
  productId: string;
  quantity: number;
  before: number | null;
};

export async function checkDelivery(
  api: BusinessApi,
  orgId: string,
  locationId: string,
  lines: DeliveryLine[],
) {
  const { products } = await api.products(orgId, locationId);
  if (!lines.length) return { products, status: 'unknown' as const };
  const stock = new Map(products.map((x) => [x.id, x.stockQuantity]));
  const states = await Promise.all(
    lines.map(async ({ productId, quantity, before }) => {
      const current = stock.get(productId);
      let history;
      try {
        history = await api.stockHistory(orgId, locationId, productId);
      } catch (error) {
        // Older servers without movement history can only confirm an unchanged count.
        if (error instanceof ApiError && error.status === 501 && current === before)
          return 'unreceived';
        throw error;
      }
      const after = (before ?? 0) + quantity;
      const matches = history.movements.filter(
        (m) => m.kind === 'delivery' && m.change === quantity,
      );
      const latest = history.movements[0];
      if (current === after && latest?.quantityAfter === after && latest === matches[0])
        return 'received';
      // An intervening stocktake can explain a different count without a receipt.
      const counted = latest?.kind === 'stocktake' && latest.quantityAfter === current;
      if (!matches.length && history.movements.length < 100 && (current === before || counted))
        return 'unreceived';
      return 'unknown';
    }),
  );
  const status = states.every((s) => s === 'received')
    ? 'received'
    : states.every((s) => s === 'unreceived')
      ? 'unreceived'
      : 'unknown';
  return { products, status };
}

// Older drafts stored the submitted lines alone.
// `supplier` is the filter a delivery was sent with.
// `details` is everything else the request said (N73): the same key may only repeat the same body.
export type StockSubmission = {
  key: string;
  lines: DeliveryLine[];
  supplier?: string;
  details?: { items: DeliveryItem[]; extra: object };
};
export type StockDraft = StockSubmission | DeliveryLine[] | null;

export function newStockKey() {
  return `stock-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function stockSubmission(previous: StockDraft, lines: DeliveryLine[]): StockSubmission {
  if (previous && !Array.isArray(previous) && previous.lines.length === lines.length) {
    const byId = new Map(lines.map((line) => [line.productId, line]));
    // The server compares the entire body, including row order.
    if (
      previous.lines.every(({ productId, quantity, before }) => {
        const next = byId.get(productId);
        return next?.quantity === quantity && next.before === before;
      })
    )
      return previous;
  }
  return {
    key: newStockKey(),
    lines,
  };
}

export function stockRejected(cause: unknown) {
  return (
    cause instanceof ApiError &&
    cause.status >= 400 &&
    cause.status < 500 &&
    cause.status !== 408 &&
    cause.code !== 'REQUEST_IN_PROGRESS' &&
    cause.code !== 'CONFLICT'
  );
}
