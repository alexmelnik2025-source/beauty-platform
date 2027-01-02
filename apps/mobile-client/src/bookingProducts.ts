import type { ClientApi, ClientAppointment } from './api';
import { normalizePhone } from './phone';
import { withNetworkTimeout } from './withNetworkTimeout';

type PastVisit = Pick<ClientAppointment, 'id' | 'start' | 'status'> & { salon: { slug: string } };

function lastCompletedVisit(visits: PastVisit[], slug: string) {
  let latest: PastVisit | undefined;
  let latestStart = -Infinity;
  for (const visit of visits) {
    if (
      visit?.status !== 'completed' ||
      typeof visit.id !== 'string' ||
      !visit.id.trim() ||
      typeof visit.start !== 'string' ||
      visit.salon?.slug !== slug
    )
      continue;
    const start = Date.parse(visit.start);
    if (start > latestStart) {
      latestStart = start;
      latest = visit;
    }
  }
  return latest;
}

type Shop = Awaited<ReturnType<ClientApi['salonProducts']>>;
export type BookingProduct = Shop['products'][number] & { stockQuantity?: number | null };
export type BookingProducts = {
  currency: string;
  previous: BookingProduct[];
  other: BookingProduct[];
};

type Contact = { name: string | null; phone: string | null };

export function sameBookingContact(
  saved: Contact,
  form: { name: string; phone: string },
  dial: string,
) {
  if (
    !saved ||
    (saved.name !== null && typeof saved.name !== 'string') ||
    (saved.phone !== null && typeof saved.phone !== 'string')
  )
    return false;
  const name = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
  return (
    (!saved.name || name(saved.name) === name(form.name)) &&
    (!saved.phone || normalizePhone(saved.phone, dial) === normalizePhone(form.phone, dial))
  );
}

// Both booking confirmation endpoints limit distinct products and pieces per product.
const MAX_PRODUCTS = 10;
const MAX_PIECES = 10;

export function remaining(product: BookingProduct) {
  if (
    product?.available !== true ||
    typeof product.id !== 'string' ||
    !product.id.trim() ||
    typeof product.name !== 'string' ||
    !product.name.trim() ||
    !Number.isSafeInteger(product.priceGrosze) ||
    product.priceGrosze < 0
  )
    return 0;
  const stock = product.stockQuantity ?? MAX_PIECES;
  return Number.isSafeInteger(stock) && stock > 0 ? Math.min(stock, MAX_PIECES) : 0;
}

/** What the salon used at the last visit that took place, without what already goes to the next. */
export async function usedLastTime(
  api: Pick<ClientApi, 'appointments' | 'usedProducts'>,
  slug: string,
) {
  const history = await withNetworkTimeout(api.appointments('past'));
  const visit = Array.isArray(history?.items) && lastCompletedVisit(history.items, slug);
  if (!visit) return [];
  const used = await withNetworkTimeout(api.usedProducts(visit.id));
  return Array.isArray(used?.products)
    ? used.products.filter((p) => p && p.available === true && p.reservedForNext === false)
    : [];
}

export async function loadBookingProducts(
  api: Pick<ClientApi, 'appointments' | 'usedProducts' | 'salonProducts'>,
  slug: string,
  includeHistory: boolean,
  signal?: AbortSignal,
  country?: string,
): Promise<BookingProducts | null> {
  const shop = await withNetworkTimeout(api.salonProducts(slug, signal, country));
  if (signal?.aborted) return null;
  if (
    !Array.isArray(shop?.fulfillment) ||
    !Array.isArray(shop.products) ||
    typeof shop.currency !== 'string' ||
    !/^[A-Z]{3}$/.test(shop.currency)
  )
    throw new TypeError('Invalid booking catalog');
  if (!shop.fulfillment.includes('pickup_at_salon')) return null;
  const catalog = new Map(shop.products.filter((p) => remaining(p) > 0).map((p) => [p.id, p]));
  if (!catalog.size) return null;

  const previous: BookingProduct[] = [];
  if (includeHistory) {
    const history = await withNetworkTimeout(api.appointments('past'));
    if (signal?.aborted) return null;
    if (!Array.isArray(history?.items)) throw new TypeError('Invalid visit history');
    const visit = lastCompletedVisit(history.items, slug);
    if (visit) {
      const used = await withNetworkTimeout(api.usedProducts(visit.id));
      if (signal?.aborted) return null;
      if (!Array.isArray(used?.products)) throw new TypeError('Invalid visit products');
      for (const p of used.products) {
        if (!p) continue;
        const product = catalog.get(p.id);
        // A saved product is already transferred by the server. Never offer it again in the grid.
        catalog.delete(p.id);
        if (product && p.available === true && p.reservedForNext === false) previous.push(product);
      }
    }
  }
  return previous.length || catalog.size
    ? { currency: shop.currency, previous, other: [...catalog.values()] }
    : null;
}

export function changeQuantity(ids: string[], product: BookingProduct, direction: 1 | -1) {
  if (direction === 1) {
    if (!ids.includes(product.id) && new Set(ids).size >= MAX_PRODUCTS) return ids;
    return ids.filter((id) => id === product.id).length < remaining(product)
      ? [...ids, product.id]
      : ids;
  }
  const index = ids.lastIndexOf(product.id);
  return index < 0 ? ids : [...ids.slice(0, index), ...ids.slice(index + 1)];
}

export type BookingSelection = {
  items: BookingProducts | null;
  ids: string[];
  personalIds: string[];
  removed: string[];
};

export function refreshSelection(
  current: BookingSelection,
  items: BookingProducts | null,
): BookingSelection {
  const available = new Map(
    items ? [...items.previous, ...items.other].map((p) => [p.id, remaining(p)]) : [],
  );
  const missing = new Map<string, number>();
  const ids = current.ids.filter((id) => {
    const left = available.get(id) ?? 0;
    if (left <= 0) {
      missing.set(id, (missing.get(id) ?? 0) + 1);
      return false;
    }
    available.set(id, left - 1);
    return true;
  });
  const old = current.items;
  const removed =
    old && missing.size
      ? [...old.previous, ...old.other]
          .filter((p) => missing.has(p.id))
          .map((p) => `${p.name} × ${missing.get(p.id)}`)
      : [];
  return { items, ids, personalIds: current.personalIds.filter((id) => ids.includes(id)), removed };
}

export function changeSelection(
  current: BookingSelection,
  product: BookingProduct,
  direction: 1 | -1,
): BookingSelection {
  const ids = changeQuantity(current.ids, product, direction);
  // A contact edit can move a suggestion into the general catalog. Remember its origin until sign-out.
  const personal = new Set(current.personalIds);
  if (!ids.includes(product.id)) personal.delete(product.id);
  else if (current.items?.previous.some((p) => p.id === product.id)) personal.add(product.id);
  return { ...current, ids, personalIds: [...personal] };
}

export function switchBookingAccount(current: BookingSelection): BookingSelection {
  const ids = current.ids.filter((id) => !current.personalIds.includes(id));
  // Keep the public rows visible even if the new catalog request fails.
  const items = current.items && { ...current.items, previous: [] };
  return { items, ids, personalIds: [], removed: [] };
}
