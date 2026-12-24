import { ApiError, type ClientApi, type VisitProducts } from './api';
import { withNetworkTimeout } from './withNetworkTimeout';

type Reservation = VisitProducts['reservations'][number];

export function visitRows(items: Reservation[]) {
  const groups = new Map<string, Reservation & { key: string; ids: string[] }>();
  for (const item of items) {
    if (item.status === 'cancelled') continue;
    const key = JSON.stringify([item.productId ?? item.id, item.unitPriceGrosze, item.status]);
    const group = groups.get(key);
    if (!group) groups.set(key, { ...item, key, ids: [item.id] });
    else {
      group.quantity += item.quantity;
      group.totalGrosze += item.totalGrosze;
      group.ids.push(item.id);
    }
  }
  return [...groups.values()];
}

const reserved = (data: VisitProducts, id: string) =>
  data.reservations.some((r) => r.id === id && r.status === 'reserved');

// Only cancel the original IDs, even if a retry follows another addition.
export async function removeReservations(
  api: ClientApi,
  visitId: string,
  data: VisitProducts,
  ids: string[],
  update: (data: VisitProducts) => void,
) {
  for (const id of ids) {
    if (!reserved(data, id)) continue;
    data = await withNetworkTimeout(api.unreserveProduct(visitId, id));
    update(data);
  }
  return data;
}

// Keep the identity of both sides of a change across a lost response or a closed picker.
export function quantityChange(before: VisitProducts, productId: string, direction: 1 | -1) {
  const rows = before.reservations.filter(
    (r) => r.productId === productId && r.status === 'reserved',
  );
  const target = direction === -1 ? (rows.find((r) => r.quantity === 1) ?? rows[0]) : undefined;
  const quantity = target ? target.quantity - 1 : 1;
  const previous = new Set(before.reservations.map((r) => r.id));
  const created = (data: VisitProducts) =>
    data.reservations.find(
      (r) => r.productId === productId && r.quantity === quantity && !previous.has(r.id),
    );
  function done(data: VisitProducts) {
    return target ? !reserved(data, target.id) : !!created(data);
  }
  async function run(api: ClientApi, visitId: string, data: VisitProducts) {
    if (done(data) || !data.canChange || (direction === -1 && !target)) return data;
    // Secure a smaller legacy reservation first. A failed POST must leave the original intact.
    if (quantity && !created(data)) {
      if (!data.available.find((p) => p.id === productId)?.available)
        throw new ApiError(409, 'Unavailable', 'OUT_OF_STOCK');
      data = await withNetworkTimeout(api.reserveProduct(visitId, productId, quantity));
    }
    if (!target || !reserved(data, target.id)) return data;
    if (quantity && created(data)?.status !== 'reserved')
      throw new TypeError('Missing replacement');
    return withNetworkTimeout(api.unreserveProduct(visitId, target.id));
  }
  return { direction, done, run };
}
