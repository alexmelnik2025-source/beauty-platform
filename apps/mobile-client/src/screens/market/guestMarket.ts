import { readGuestData, writeGuestData } from './guestStorage';
import type { Basket } from '../../shop';
import type { Ticket } from '../pickupOrder';
import type { BasketRow } from './basketStock';
import { sellerKey } from './catalog';

// Keep writes (including sign-in cleanup) in order, and read only after the previous write.
function deviceList<T>(key: string, valid: (item: T) => boolean, secureOnly = false) {
  let pending = Promise.resolve();
  function enqueue<R>(work: () => Promise<R>, fallback: R) {
    const result = pending.then(work).catch(() => fallback);
    pending = result.then(() => undefined);
    return result;
  }
  async function read(): Promise<T[]> {
    const raw = await readGuestData(key, secureOnly);
    const list: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(list) ? list.filter(valid) : [];
  }
  function write(values: T[]) {
    return writeGuestData(key, values.length ? JSON.stringify(values) : null, secureOnly);
  }
  return {
    load: () => enqueue(read, []),
    save: (values: T[]) => enqueue(() => write(values), undefined),
    update: (change: (values: T[]) => T[]) =>
      enqueue(async () => write(change(await read())), undefined),
  };
}

type Line = { personId?: string; row: BasketRow; quantity: number; courier: boolean };
const lines = deviceList<Line>('beauty.market.guest.basket', (line) => {
  const row = line?.row;
  const offer = row?.offers?.[0];
  return (
    !!offer?.salon?.slug &&
    typeof offer.salon.name === 'string' &&
    typeof row.id === 'string' &&
    row.id === offer.productId &&
    typeof row.name === 'string' &&
    typeof offer.currency === 'string' &&
    Number.isSafeInteger(offer.priceGrosze) &&
    Number.isInteger(line.quantity) &&
    line.quantity > 0 &&
    line.quantity <= 999
  );
});

export async function loadGuestBasket(personId?: string) {
  const saved = (await lines.load()).filter((line) => !line.personId || line.personId === personId);
  return {
    basket: new Map(saved.map(({ row, quantity }) => [row.id, quantity])),
    rows: saved.map(({ row }) => row),
    couriers: new Set(saved.filter((line) => line.courier).map(({ row }) => sellerKey(row))),
  };
}

export function saveGuestBasket(
  rows: BasketRow[],
  basket: Basket,
  couriers: Set<string>,
  personId?: string,
) {
  return lines.save(
    rows.flatMap((row) => {
      const quantity = basket.get(row.id);
      return quantity ? [{ personId, row, quantity, courier: couriers.has(sellerKey(row)) }] : [];
    }),
  );
}

const tickets = deviceList<Ticket>(
  'beauty.market.guest.orders',
  (order) =>
    typeof order?.id === 'string' &&
    !!order.id &&
    typeof order.currency === 'string' &&
    Number.isSafeInteger(order.totalGrosze) &&
    Array.isArray(order.items) &&
    order.items.every(
      (item) => typeof item?.name === 'string' && Number.isInteger(item.quantity),
    ) &&
    ['new', 'accepted', 'shipped', 'delivered', 'cancelled'].includes(order.status),
  true,
);

// These contact fields are not displayed in a ticket.
const receipt = (order: Ticket) => ({ ...order, name: '', email: null, phone: null });
export const guestOrders = {
  load: tickets.load,
  save: (rows: Ticket[]) => tickets.save(rows.map(receipt)),
};

export function rememberGuestOrder(order: Ticket) {
  return tickets.update((old) => [receipt(order), ...old.filter((row) => row.id !== order.id)]);
}
