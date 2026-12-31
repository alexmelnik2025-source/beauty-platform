import { ApiError, type ClientApi, type VisitProducts } from './api';
import { withNetworkTimeout } from './withNetworkTimeout';

/** What changing the products needs: a signed-in client's visit or the one behind a token. */
export type VisitProductsApi = Pick<
  ClientApi,
  'visitProducts' | 'reserveProduct' | 'unreserveProduct'
>;
type Reservation = VisitProducts['reservations'][number];

const hasText = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const isPrice = (value: number) => Number.isSafeInteger(value) && value >= 0;

function completeRow(row: Reservation) {
  return (
    hasText(row?.id) &&
    hasText(row.name) &&
    (row.productId === null || hasText(row.productId)) &&
    ['reserved', 'handed', 'expired', 'cancelled'].includes(row.status) &&
    Number.isSafeInteger(row.quantity) &&
    row.quantity > 0 &&
    isPrice(row.unitPriceGrosze) &&
    isPrice(row.totalGrosze)
  );
}

export function visitRows(items: Reservation[]) {
  const groups = new Map<string, Reservation & { key: string; ids: string[] }>();
  if (!Array.isArray(items)) return [];
  for (const item of items) {
    if (!completeRow(item) || item.status === 'cancelled') continue;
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
  data.reservations.some((r) => r?.id === id && r.status === 'reserved');

// A partial write response cannot confirm a change or authorise another deletion.
function checkResponse(data: VisitProducts) {
  if (
    !Array.isArray(data?.reservations) ||
    !data.reservations.every(completeRow) ||
    !Array.isArray(data.available) ||
    typeof data.canChange !== 'boolean'
  ) {
    throw new TypeError('Incomplete visit products');
  }
  return data;
}

async function cancelReservation(api: VisitProductsApi, visitId: string, id: string) {
  const data = checkResponse(await api.unreserveProduct(visitId, id));
  if (reserved(data, id)) throw new TypeError('Reservation still active');
  return data;
}

// Only cancel the original IDs, even if a retry follows another addition.
export async function removeReservations(
  api: VisitProductsApi,
  visitId: string,
  data: VisitProducts,
  ids: string[],
  update: (data: VisitProducts) => void,
) {
  for (const id of ids) {
    if (!data.canChange) break;
    if (!reserved(data, id)) continue;
    data = await withNetworkTimeout(cancelReservation(api, visitId, id));
    update(data);
  }
  return data;
}

// Keep the identity of both sides of a change across a lost response or a closed picker.
export function quantityChange(before: VisitProducts, productId: string, direction: 1 | -1) {
  const rows = before.reservations.filter(
    (r) => completeRow(r) && r.productId === productId && r.status === 'reserved',
  );
  const target = direction === -1 ? (rows.find((r) => r.quantity === 1) ?? rows[0]) : undefined;
  const quantity = target ? target.quantity - 1 : 1;
  const previous = new Set(before.reservations.map((r) => r?.id));
  const created = (data: VisitProducts) =>
    data.reservations.find(
      (r) =>
        completeRow(r) &&
        r.productId === productId &&
        r.quantity === quantity &&
        !previous.has(r.id) &&
        (r.status === 'reserved' || r.status === 'handed'),
    );
  function done(data: VisitProducts) {
    return target ? !reserved(data, target.id) : !!created(data);
  }
  async function apply(api: VisitProductsApi, visitId: string, data: VisitProducts) {
    if (done(data) || !data.canChange || (direction === -1 && !target)) return data;
    // Secure a smaller legacy reservation first. A failed POST must leave the original intact.
    if (quantity && !created(data)) {
      if (!data.available.find((p) => p.id === productId)?.available)
        throw new ApiError(409, 'Unavailable', 'OUT_OF_STOCK');
      data = checkResponse(await api.reserveProduct(visitId, productId, quantity));
    }
    if (!target) {
      if (!created(data)) throw new TypeError('Missing reservation');
      return data;
    }
    if (!data.canChange || !reserved(data, target.id)) return data;
    if (quantity && created(data)?.status !== 'reserved')
      throw new TypeError('Missing replacement');
    try {
      return await cancelReservation(api, visitId, target.id);
    } catch (error) {
      if (!quantity) throw error;
      // The deletion may have succeeded. Roll back only our own replacement
      // and only while the original is still held.
      const current = checkResponse(await api.visitProducts(visitId));
      if (!reserved(current, target.id)) return current;
      const replacement = created(data);
      if (current.canChange && replacement && reserved(current, replacement.id)) {
        await api.unreserveProduct(visitId, replacement.id);
      }
      throw error;
    }
  }

  // A timeout ends the wait, not the write. A retry can observe the completed
  // change on the server or join the same request, but cannot race a second POST.
  let pending: Promise<VisitProducts> | undefined;
  function run(api: VisitProductsApi, visitId: string, data: VisitProducts) {
    if (done(data)) return Promise.resolve(data);
    pending ??= apply(api, visitId, data).finally(() => {
      pending = undefined;
    });
    return withNetworkTimeout(pending);
  }
  return { direction, done, run };
}
