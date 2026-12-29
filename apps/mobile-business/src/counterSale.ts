import {
  ApiError,
  type CounterProduct,
  type CounterSaleBody,
  type CounterVisit,
  type CustomerDetail,
} from './api';
import { INTL_LOCALE, salonFormatter, type DayLocale } from './day';

/**
 * "Sprzedaż" over the counter: what was chosen, who buys and what is sent to the server. No React
 * Native here — tested in Vitest (test/counter-sale.test.ts).
 */

/** Product id → pieces, in the order they were chosen. */
export type Cart = Readonly<Record<string, number>>;

export type Buyer =
  | { kind: 'street' }
  | { kind: 'client'; customerId: string; name: string }
  | {
      kind: 'visit';
      appointmentId: string;
      name: string;
      staffName: string;
      /** The bill of the visit is still open: the products can be paid with it. */
      onBill: boolean;
    };
export const STREET: Buyer = { kind: 'street' };

export type CounterMethod = 'cash' | 'card' | 'blik';
/** "onBill" = paid together with the visit. */
export type PayChoice = CounterMethod | 'onBill';

/** The server takes at most 99 pieces of one product and 50 products in one sale. */
const MAX_PIECES = 99;
const MAX_PRODUCTS = 50;

function limitOf({ priceGrosze, available }: CounterProduct): number {
  if (!Number.isSafeInteger(priceGrosze) || priceGrosze < 0) return 0;
  // Only an explicit null means that stock is not tracked.
  if (available === null) return MAX_PIECES;
  return Number.isSafeInteger(available) && available > 0 ? Math.min(available, MAX_PIECES) : 0;
}

export function mayAdd(cart: Cart, product: CounterProduct): boolean {
  const count = cart[product.id] ?? 0;
  return count < limitOf(product) && (count > 0 || Object.keys(cart).length < MAX_PRODUCTS);
}

/** One piece more or less, never above what is free to sell. */
export function changeCount(cart: Cart, product: CounterProduct, step: 1 | -1): Cart {
  if (step === 1 && !mayAdd(cart, product)) return cart;
  const count = (cart[product.id] ?? 0) + step;
  if (count > 0) return { ...cart, [product.id]: count };
  const { [product.id]: _, ...rest } = cart;
  return rest;
}

/** The choice after the products were read again: what is still there stays chosen. */
export function keepChoice(cart: Cart, products: readonly CounterProduct[]): Cart {
  return Object.fromEntries(
    cartLines(cart, products).map(({ product, quantity }) => [product.id, quantity]),
  );
}

export function cartLines(cart: Cart, products: readonly CounterProduct[]) {
  const known = new Map(products.map((p) => [p.id, p]));
  // The refreshed products can render before the cart update takes effect.
  return Object.entries(cart).flatMap(([id, count]) => {
    const product = known.get(id);
    if (!product || !Number.isSafeInteger(count) || count <= 0) return [];
    const quantity = Math.min(count, limitOf(product));
    return quantity > 0 ? [{ product, quantity, totalGrosze: quantity * product.priceGrosze }] : [];
  });
}
export type CartLine = ReturnType<typeof cartLines>[number];

export function cartTotal(lines: readonly CartLine[]) {
  return lines.reduce(
    (sum, line) => ({
      pieces: sum.pieces + line.quantity,
      amountGrosze: sum.amountGrosze + line.totalGrosze,
    }),
    { pieces: 0, amountGrosze: 0 },
  );
}

export const visitBuyer = (visit: CounterVisit): Buyer => ({
  kind: 'visit',
  appointmentId: visit.appointmentId,
  name: visit.name,
  staffName: visit.staffName,
  onBill: visit.onBill,
});

/** A client found by name who is also here today is sold to as the client of that visit. */
export function foundBuyer(
  client: { id: string; name: string },
  visits: readonly CounterVisit[],
): Buyer {
  const visit = visits.find((v) => v.customerId === client.id);
  return visit ? visitBuyer(visit) : { kind: 'client', customerId: client.id, name: client.name };
}

/** `sellerId` is null for the salon. Only owners and managers choose it. */
export function saleBody(
  lines: readonly CartLine[],
  buyer: Buyer,
  method: PayChoice,
  sellerId: string | null,
  manages: boolean,
): CounterSaleBody {
  return {
    items: lines.map(({ product, quantity }) => ({
      productId: product.id,
      quantity,
      unitPriceGrosze: product.priceGrosze,
      available: product.available,
    })),
    paymentMethod: method === 'onBill' ? null : method,
    ...(manages && method !== 'onBill' ? { saleStaffId: sellerId } : {}),
    ...(buyer.kind === 'visit' ? { appointmentId: buyer.appointmentId } : {}),
    ...(buyer.kind === 'client' ? { customerId: buyer.customerId } : {}),
  };
}

export type SaleProblem = 'changed' | 'visitPaid' | 'unconfirmed' | 'other';

/** Without a clear refusal the sale may have been written: only the same request may follow. */
export function saleProblem(error: unknown): SaleProblem {
  if (
    !(error instanceof ApiError) ||
    error.status < 400 ||
    error.status >= 500 ||
    error.status === 408
  )
    return 'unconfirmed';
  switch (error.code) {
    case 'PRICE_CHANGED':
    case 'STOCK_CHANGED':
    case 'OUT_OF_STOCK':
      return 'changed';
    case 'VISIT_ALREADY_PAID':
    case 'NOT_COMPLETED':
      return 'visitPaid';
  }
  // A product, client or visit that is no longer there: everything is read again.
  return error.status === 404 ? 'changed' : 'other';
}

/** The request of a sale. The key stays the same however often it is repeated. */
export type Submission = { key: string; body: CounterSaleBody };
export const submission = (body: CounterSaleBody): Submission => ({
  key: `sale-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`,
  body,
});

/** What the client bought before this visit, newest first: "Pasta — 12 listopada". */
export function boughtBefore(
  products: CustomerDetail['products'],
  appointmentId: string,
  timeZone: string,
  locale: DayLocale,
  now = new Date(),
): { name: string; date: string }[] {
  const thisYear = now.getUTCFullYear();
  return products.purchases
    .filter((p) => p.appointmentId !== appointmentId)
    .map((p) => {
      const at = new Date(p.start);
      return {
        name: p.quantity > 1 ? `${p.name} × ${p.quantity}` : p.name,
        date:
          salonFormatter(
            timeZone,
            {
              day: 'numeric',
              month: 'long',
              ...(at.getUTCFullYear() === thisYear ? {} : { year: 'numeric' }),
            },
            INTL_LOCALE[locale],
          )?.format(at) ?? '',
      };
    });
}
