import type { ShippingOrder, ShopOrders } from './api';

export type VisitOrder = ShopOrders['orders'][number];
export type WaitingOrder =
  | { kind: 'visit'; id: string; row: VisitOrder; date: string; time: string; currency: string }
  | {
      kind: 'pickup';
      id: string;
      row: ShippingOrder;
      date: string;
      time: string;
      currency: string;
    };

export type ClientOrders = { key: string; orders: WaitingOrder[] };
export type OrderSections = {
  today: ClientOrders[];
  earlier: ClientOrders[];
  later: ClientOrders[];
};

const plain = (value: string | null | undefined) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLocaleLowerCase() : '';

/**
 * Who the order belongs to. Two people can share a name, and a phone can belong to a family, so
 * both must match. Without a contact only the orders of one visit are certainly of one client.
 */
function clientKey(order: WaitingOrder): string {
  const name = plain(order.kind === 'visit' ? order.row.clientName : order.row.name);
  const phone = (order.kind === 'visit' ? order.row.clientPhone : order.row.phone) ?? '';
  const digits = phone.replace(/\D/g, '');
  const email = order.kind === 'pickup' ? plain(order.row.email) : '';
  const who =
    name && digits
      ? [name, digits]
      : name && email
        ? [name, email]
        : order.kind === 'visit' && order.row.appointmentId
          ? ['visit', order.row.appointmentId, name]
          : ['order', order.id];
  // One sum is shown on the card, so it cannot mix currencies.
  return JSON.stringify([...who, order.currency]);
}

const at = (order: WaitingOrder) => order.date + ' ' + order.time;

/**
 * One card per client: today's first, then everything not collected on earlier days. A client who
 * comes today gets the older orders on the same card.
 */
export function groupOrders(orders: readonly WaitingOrder[], today: string): OrderSections {
  const clients = new Map<string, WaitingOrder[]>();
  for (const order of orders) {
    const key = clientKey(order);
    const rows = clients.get(key);
    if (rows) rows.push(order);
    else clients.set(key, [order]);
  }
  const sections: OrderSections = { today: [], earlier: [], later: [] };
  for (const [key, rows] of clients) {
    const now = rows.filter((row) => row.date === today);
    const past = rows.filter((row) => row.date < today);
    const first = now.length ? now : past;
    const rest = rows.filter((row) => !first.includes(row));
    const byTime = (a: WaitingOrder, b: WaitingOrder) => at(a).localeCompare(at(b));
    const group = { key, orders: [...first.sort(byTime), ...rest.sort(byTime)] };
    sections[now.length ? 'today' : past.length ? 'earlier' : 'later'].push(group);
  }
  const byFirst = (a: ClientOrders, b: ClientOrders) =>
    at(a.orders[0]!).localeCompare(at(b.orders[0]!));
  sections.today.sort(byFirst);
  sections.later.sort(byFirst);
  // The freshest first: an order from yesterday is more likely to be asked for.
  sections.earlier.sort((a, b) => byFirst(b, a));
  return sections;
}

export const orderCount = (groups: readonly ClientOrders[]) =>
  groups.reduce((sum, group) => sum + group.orders.length, 0);
/** A visit's order can be handed over only once the client came; a shop order at any time. */
export const handable = (order: WaitingOrder) => order.kind === 'pickup' || order.row.canHandOver;
