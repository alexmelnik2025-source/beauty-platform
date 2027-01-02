/**
 * N75: what to order from a supplier, and why. The app and the cabinet count it the same way:
 * (sold + used at work) × (delivery time + reserve) − free − on the way, up to a whole box.
 * Only a suggestion: a person changes the numbers and sends the order.
 */
export interface OrderProduct {
  id: string;
  name: string;
  supplier: string | null;
  active: boolean;
  /** null = the salon does not count the pieces, so nothing can be suggested. */
  stockQuantity: number | null;
  effectiveLowStockAt: number | null;
  purchasePriceGrosze?: number | null;
}

export interface SentOrder {
  id: string;
  supplier: string | null;
  status: 'draft' | 'sent';
  version: number;
  leadDays: number;
  reserveWeeks: number;
  sentAt: string | null;
  items: { productId: string | null; name: string; quantity: number; received: number }[];
}

export interface OrderBook {
  orders: SentOrder[];
  packs: { productId: string; packSize: number }[];
  terms: { supplier: string | null; leadDays: number; reserveWeeks: number }[];
}

/** What a person typed over the saved draft; '' = not written. */
export interface OrderEdit {
  /** The saved draft it started from; null = there was none. */
  version: number | null;
  lead: string;
  reserve: string;
  /** Only numbers a person chose; the others follow the suggestion. */
  pieces: Record<string, string>;
  packs: Record<string, string>;
}

export interface OrderStock {
  sold30: ReadonlyMap<string, number>;
  work30: ReadonlyMap<string, number>;
  held: ReadonlyMap<string, number>;
}

export interface OrderLine<T extends OrderProduct = OrderProduct> {
  product: T;
  /** Gone in the last 30 days: sold and used at work. */
  gone: number;
  /** For the whole time until the next order; or the least the salon wants to have. */
  need: number;
  /** `need` comes from "Kończy się przy", not from the sales. */
  atLeast: number | null;
  free: number;
  onWay: number;
  rest: number;
  pack: number;
  suggested: number;
  packText: string;
  packWrong: boolean;
  text: string;
  /** undefined = what is typed is not a number of pieces. */
  quantity: number | undefined;
  /** Something to order, or it is on the way, or a person wrote a number. */
  listed: boolean;
}

const DEFAULT_LEAD = 7;
const DEFAULT_RESERVE = 4;

export const supplierKey = (name: string | null | undefined) => (name ?? '').trim().toLowerCase();

/** A whole number in the range, otherwise undefined. */
export function wholeNumber(text: string, min: number, max: number): number | undefined {
  const typed = text.trim();
  if (!/^\d{1,6}$/.test(typed)) return undefined;
  const value = Number(typed);
  return value >= min && value <= max ? value : undefined;
}

/** Pieces a product still waits for, over all the orders a person marked as sent. */
export function piecesOnWay(orders: readonly SentOrder[]): Map<string, number> {
  const way = new Map<string, number>();
  for (const order of orders) {
    if (order.status !== 'sent') continue;
    for (const { productId, quantity, received } of order.items)
      if (productId && quantity > received)
        way.set(productId, (way.get(productId) ?? 0) + quantity - received);
  }
  return way;
}

export function draftOf(book: OrderBook, key: string): SentOrder | undefined {
  return book.orders.find((x) => x.status === 'draft' && supplierKey(x.supplier) === key);
}

/** The saved draft, or a fresh one with the supplier's last terms. */
export function startEdit(book: OrderBook, key: string): OrderEdit {
  const draft = draftOf(book, key);
  const terms = draft ?? book.terms.find((x) => supplierKey(x.supplier) === key);
  return {
    version: draft?.version ?? null,
    lead: String(terms?.leadDays ?? DEFAULT_LEAD),
    reserve: String(terms?.reserveWeeks ?? DEFAULT_RESERVE),
    pieces: Object.fromEntries(
      (draft?.items ?? []).flatMap((x) => (x.productId ? [[x.productId, String(x.quantity)]] : [])),
    ),
    packs: {},
  };
}

export function planOrder<T extends OrderProduct>(
  products: readonly T[],
  stock: OrderStock,
  book: OrderBook,
  key: string,
  edit: OrderEdit,
) {
  const lead = wholeNumber(edit.lead, 0, 365);
  const reserve = wholeNumber(edit.reserve, 0, 52);
  const days = (lead ?? DEFAULT_LEAD) + 7 * (reserve ?? DEFAULT_RESERVE);
  const way = piecesOnWay(book.orders);
  const packs = new Map(book.packs.map((x) => [x.productId, x.packSize]));
  const lines = products
    .filter((x) => x.active && supplierKey(x.supplier) === key)
    .map((product): OrderLine<T> => {
      const { id, stockQuantity } = product;
      const counted = stockQuantity !== null;
      const gone = (stock.sold30.get(id) ?? 0) + (stock.work30.get(id) ?? 0);
      const forTime = Math.ceil((gone * days) / 30);
      const least = (product.effectiveLowStockAt ?? 0) + 1;
      const need = counted ? Math.max(forTime, least) : 0;
      const free = Math.max(0, (stockQuantity ?? 0) - (stock.held.get(id) ?? 0));
      const onWay = way.get(id) ?? 0;
      const rest = Math.max(0, need - free - onWay);
      const packText = edit.packs[id] ?? String(packs.get(id) ?? '');
      const typedPack = packText.trim() ? wholeNumber(packText, 1, 100_000) : 1;
      const pack = typedPack ?? 1;
      const suggested = Math.min(100_000, Math.ceil(rest / pack) * pack);
      const text = edit.pieces[id] ?? String(suggested);
      const quantity = wholeNumber(text, 0, 100_000);
      return {
        product,
        gone,
        need,
        atLeast: least > forTime ? least - 1 : null,
        free,
        onWay,
        rest,
        pack,
        suggested,
        packText,
        packWrong: typedPack === undefined,
        text,
        quantity,
        listed: suggested > 0 || onWay > 0 || edit.pieces[id] !== undefined,
      };
    });
  const ordered = lines.filter((x) => x.quantity);
  return {
    lead,
    reserve,
    days,
    lines,
    pieces: ordered.reduce((sum, x) => sum + x.quantity!, 0),
    /** Products in the order without a purchase price are not in the sum. */
    withoutPrice: ordered.filter((x) => x.product.purchasePriceGrosze == null).length,
    totalGrosze: ordered.reduce(
      (sum, x) => sum + x.quantity! * (x.product.purchasePriceGrosze ?? 0),
      0,
    ),
    wrong:
      lead === undefined ||
      reserve === undefined ||
      lines.some((x) => x.quantity === undefined || x.packWrong),
  };
}

export type OrderPlan<T extends OrderProduct = OrderProduct> = ReturnType<typeof planOrder<T>>;

/** Other terms or another box: numbers nobody chose follow the new suggestion. */
export function withTerms(
  edit: OrderEdit,
  plan: OrderPlan,
  patch: Partial<Pick<OrderEdit, 'lead' | 'reserve'>>,
  pack?: { productId: string; text: string },
): OrderEdit {
  const follows = new Set(
    plan.lines
      .filter((x) => (!pack || x.product.id === pack.productId) && x.quantity === x.suggested)
      .map((x) => x.product.id),
  );
  return {
    ...edit,
    ...patch,
    packs: pack ? { ...edit.packs, [pack.productId]: pack.text } : edit.packs,
    pieces: Object.fromEntries(Object.entries(edit.pieces).filter(([id]) => !follows.has(id))),
  };
}

/** What "Zapisz szkic" sends. */
export function orderRequest(plan: OrderPlan, edit: OrderEdit, supplier: string | null) {
  return {
    version: edit.version,
    supplier: supplier?.trim() || null,
    leadDays: plan.lead!,
    reserveWeeks: plan.reserve!,
    items: plan.lines
      .filter((x) => x.quantity || x.suggested > 0)
      .map((x) => ({ productId: x.product.id, quantity: x.quantity! })),
    packs: plan.lines
      .filter((x) => edit.packs[x.product.id] !== undefined)
      .map((x) => ({
        productId: x.product.id,
        packSize: x.packText.trim() ? Number(x.packText.trim()) : null,
      })),
  };
}

/** Everybody the salon buys from, with the number of products to order; '' = no supplier, last. */
export function orderSuppliers<T extends OrderProduct>(
  products: readonly T[],
  stock: OrderStock,
  book: OrderBook,
  edits: Readonly<Record<string, OrderEdit>> = {},
) {
  const names = new Map<string, string>();
  for (const { supplier, active } of products)
    if (active) names.set(supplierKey(supplier), supplier?.trim() ?? '');
  for (const { supplier } of book.orders)
    if (!names.has(supplierKey(supplier))) names.set(supplierKey(supplier), supplier ?? '');
  return [...names]
    .map(([key, name]) => {
      const edit = edits[key] ?? startEdit(book, key);
      const plan = planOrder(products, stock, book, key, edit);
      return {
        key,
        name,
        plan,
        count: plan.lines.filter((x) => x.quantity).length,
        open: book.orders.some((x) => supplierKey(x.supplier) === key),
      };
    })
    .sort((a, b) => Number(!a.key) - Number(!b.key) || a.name.localeCompare(b.name));
}

/** The products of the orders with their numbers, for the text to send. */
export function orderedProducts<T extends OrderProduct>(plans: readonly OrderPlan<T>[]) {
  const lines = plans.flatMap((plan) => plan.lines.filter((x) => x.quantity));
  return {
    products: lines.map((x) => x.product),
    pieces: new Map(lines.map((x) => [x.product.id, x.quantity!])),
  };
}

interface WhyWords {
  day: string;
  days: string;
  weeks: string;
  sum: string;
  atLeast: string;
  minusFree: string;
  minusWay: string;
  box: string;
}

const put = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all));

/** "45 szt. na 5 tyg. (dostawa 7 dni i zapas 4 tyg.) − 27 wolnych = 18. Karton ma 12 szt." */
export function whyOrder(line: OrderLine, plan: OrderPlan, w: WhyWords): string {
  const time = (n: number) => put(n === 1 ? w.day : w.days, { n });
  const lead = plan.lead ?? DEFAULT_LEAD;
  const first =
    line.atLeast !== null
      ? put(w.atLeast, { need: line.need, min: line.atLeast })
      : put(w.sum, {
          need: line.need,
          time: plan.days % 7 ? time(plan.days) : put(w.weeks, { n: plan.days / 7 }),
          lead: time(lead),
          reserve: put(w.weeks, { n: plan.reserve ?? DEFAULT_RESERVE }),
        });
  return [
    first,
    put(w.minusFree, { n: line.free }),
    ...(line.onWay ? [put(w.minusWay, { n: line.onWay })] : []),
    `= ${line.rest}.`,
    ...(line.pack > 1 ? [put(w.box, { n: line.pack })] : []),
  ].join(' ');
}

/** "schodzi 9 na tydzień": whole pieces, "<1" for the slow ones. */
export const perWeek = (gone: number) =>
  gone && gone * 7 < 30 ? '<1' : String(Math.round((gone * 7) / 30));

/** An order on the way, as the lines of a delivery: only what is still missing. */
export function missingPieces(order: SentOrder): Map<string, number> {
  return new Map(
    order.items.flatMap((x) =>
      x.productId && x.quantity > x.received ? [[x.productId, x.quantity - x.received]] : [],
    ),
  );
}
