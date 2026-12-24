import type { ClientApi, ClientAppointment } from './api';
import { normalizePhone } from './phone';
import { withNetworkTimeout } from './withNetworkTimeout';

type PastVisit = Pick<ClientAppointment, 'id' | 'start' | 'status'> & { salon: { slug: string } };

function lastCompletedVisit(visits: PastVisit[], slug: string) {
  let latest: PastVisit | undefined;
  for (const visit of visits) {
    if (visit.status !== 'completed' || visit.salon.slug !== slug) continue;
    if (!latest || Date.parse(visit.start) > Date.parse(latest.start)) latest = visit;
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
  const name = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
  return (
    (!saved.name || name(saved.name) === name(form.name)) &&
    (!saved.phone || normalizePhone(saved.phone, dial) === normalizePhone(form.phone, dial))
  );
}

export function remaining(product: BookingProduct) {
  return product.available ? (product.stockQuantity ?? Infinity) : 0;
}

export async function loadBookingProducts(
  api: Pick<ClientApi, 'appointments' | 'usedProducts' | 'salonProducts'>,
  slug: string,
  includeHistory: boolean,
  signal?: AbortSignal,
): Promise<BookingProducts | null> {
  const shop = await withNetworkTimeout(api.salonProducts(slug, signal));
  if (signal?.aborted || !shop.fulfillment?.includes('pickup_at_salon')) return null;
  const catalog = new Map(shop.products.filter((p) => remaining(p) > 0).map((p) => [p.id, p]));
  if (!catalog.size) return null;

  const previous: BookingProduct[] = [];
  if (includeHistory) {
    const { items } = await withNetworkTimeout(api.appointments('past'));
    const visit = lastCompletedVisit(items, slug);
    if (visit && !signal?.aborted) {
      const used = await withNetworkTimeout(api.usedProducts(visit.id));
      for (const p of used.products) {
        const product = catalog.get(p.id);
        // A saved product is already transferred by the server. Never offer it again in the grid.
        catalog.delete(p.id);
        if (product && p.available && !p.reservedForNext) previous.push(product);
      }
    }
  }
  return previous.length || catalog.size
    ? { currency: shop.currency, previous, other: [...catalog.values()] }
    : null;
}

export function changeQuantity(ids: string[], product: BookingProduct, direction: 1 | -1) {
  if (direction === 1) {
    return ids.filter((id) => id === product.id).length < remaining(product)
      ? [...ids, product.id]
      : ids;
  }
  const index = ids.lastIndexOf(product.id);
  return index < 0 ? ids : [...ids.slice(0, index), ...ids.slice(index + 1)];
}
