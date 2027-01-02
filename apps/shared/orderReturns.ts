/** N51: what the salon sees and may pay back for a return. One rule for the app and the cabinet. */
type Line = { orderItemId: string; quantity: number };
type Claim = {
  id: string;
  kind: string;
  status: 'submitted' | 'accepted' | 'received' | 'refunded' | 'rejected';
  submittedAt: string;
  refundGrosze: number | null;
  items: Line[];
};
type Order = {
  status: string;
  shippingGrosze: number;
  withdrawalThrough: string | null;
  items: (Line & { unitPriceGrosze: number })[];
  returns: Claim[];
};

/** A parcel refused at the door was never paid for: it ends when the product is back. */
export function returnOpen(order: Pick<Order, 'status'>, claim: Pick<Claim, 'status'>) {
  return (
    claim.status === 'submitted' ||
    claim.status === 'accepted' ||
    (claim.status === 'received' && order.status === 'delivered')
  );
}

/** What still needs the salon comes first by age; what is finished, the newest first. */
export function returnRows<O extends Order>(orders: O[], open: boolean) {
  return orders
    .flatMap((order) =>
      order.returns.map((claim) => ({ order, claim: claim as O['returns'][number] })),
    )
    .filter(({ order, claim }) => returnOpen(order, claim) === open)
    .sort((a, b) => (open ? 1 : -1) * a.claim.submittedAt.localeCompare(b.claim.submittedAt));
}

const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0);

/** The most the server takes, and the amount offered: delivery only when everything goes back. */
export function refundAmounts(order: Order, claim: Claim) {
  const price = new Map(order.items.map((item) => [item.orderItemId, item.unitPriceGrosze]));
  const products = (lines: Line[]) =>
    sum(lines.map((line) => line.quantity * (price.get(line.orderItemId) ?? 0)));
  const paidBack = sum(order.returns.map((other) => other.refundGrosze ?? 0));
  const deliveryBack = sum(
    order.returns.map((other) => Math.max(0, (other.refundGrosze ?? 0) - products(other.items))),
  );
  const most = Math.max(
    0,
    Math.min(
      products(claim.items) + order.shippingGrosze - deliveryBack,
      products(order.items) + order.shippingGrosze - paidBack,
    ),
  );
  const whole = sum(claim.items.map((i) => i.quantity)) === sum(order.items.map((i) => i.quantity));
  return { most, offered: whole ? most : Math.min(most, products(claim.items)) };
}

/** The money cannot go back before the parcel came: 14 days before the end of the withdrawal. */
export function firstRefundDay(order: Pick<Order, 'withdrawalThrough'>): string | null {
  if (!order.withdrawalThrough) return null;
  const day = new Date(order.withdrawalThrough + 'T00:00:00Z');
  if (Number.isNaN(day.getTime())) return null;
  day.setUTCDate(day.getUTCDate() - 14);
  return day.toISOString().slice(0, 10);
}
