/** Tasks 465, 473 — the same helpers as in apps/mobile-business/src/stock.ts (unit-tested there). */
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
  if (items.every((x) => x.supplier === null || x.supplier.trim() === '')) return line(items);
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
  const stock = Math.max(item.stockQuantity ?? 0, 0);
  const target = Math.max(sold30, (item.effectiveLowStockAt ?? 0) + 1, 1);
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
  if (items.every((x) => x.supplier === null || x.supplier.trim() === '')) {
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
