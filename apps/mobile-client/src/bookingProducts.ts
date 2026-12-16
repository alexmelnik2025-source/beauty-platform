import type { ClientApi, ClientAppointment, UsedProducts } from './api';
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

export type BookingProducts = Pick<UsedProducts, 'currency' | 'products'>;

export async function previousProducts(
  api: Pick<ClientApi, 'appointments' | 'usedProducts'>,
  slug: string,
): Promise<BookingProducts | null> {
  const { items } = await withNetworkTimeout(api.appointments('past'));
  const visit = lastCompletedVisit(items, slug);
  if (!visit) return null;
  const used = await withNetworkTimeout(api.usedProducts(visit.id));
  const products = used.products.filter((p) => p.available && !p.reservedForNext);
  return products.length ? { currency: used.currency, products } : null;
}
