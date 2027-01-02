import type { Prisma } from '../generated/prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * "Wallet" (owner 26.12.2026): a voucher that paid for a visit appears in the account of the
 * visit's client, found by the email of the salon card like everything else in the client app.
 * The first link wins, so paying for someone else never moves the voucher; no account (or an
 * erased card) links nothing. The caller holds the visit and voucher rows.
 */
export async function linkVoucherToVisitClient(
  tx: Tx,
  voucherId: string,
  appointmentId: string,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE gift_voucher v SET person_id = p.id
    FROM appointment a
    JOIN customer c ON c.id = a.customer_id AND c.anonymized_at IS NULL
    JOIN person p ON p.email = c.email
    WHERE v.id = ${voucherId}::uuid AND v.person_id IS NULL AND a.id = ${appointmentId}::uuid`;
}

/**
 * The salon erases the client's data: its vouchers leave the account, and stay valid by code.
 * Unpaid orders are cancelled; the client's name and the gift cards (written by them, or of the
 * gifts they got) go. Returns the orders it changed.
 */
export async function unlinkVouchers(
  tx: Tx,
  email: string,
  organizationId: string,
): Promise<string[]> {
  const orders = await tx.$queryRaw<{ id: string; bought: boolean }[]>`
    SELECT o.id, (buyer.email IS NOT DISTINCT FROM ${email}) AS bought
    FROM gift_voucher_order o
    JOIN location l ON l.id = o.location_id AND l.organization_id = ${organizationId}::uuid
    LEFT JOIN person buyer ON buyer.id = o.person_id
    LEFT JOIN gift_voucher v ON v.id = o.voucher_id
    LEFT JOIN person holder ON holder.id = v.person_id
    WHERE buyer.email = ${email} OR holder.email = ${email}
    ORDER BY o.id
    FOR UPDATE OF o`;
  const now = new Date();
  const card = { giftTo: null, giftMessage: null, giftFrom: null };
  const bought = orders.filter((o) => o.bought).map((o) => o.id);
  const ids = orders.map((o) => o.id);
  await tx.giftVoucherOrder.updateMany({ where: { id: { in: ids } }, data: card });
  // The salon's voucher list shows who bought it, unless the salon wrote something else there.
  await tx.$executeRaw`UPDATE gift_voucher v SET recipient = NULL FROM gift_voucher_order o
    WHERE o.voucher_id = v.id AND o.id = ANY(${bought}::uuid[]) AND v.recipient = o.buyer_name`;
  await tx.giftVoucherOrder.updateMany({
    where: { id: { in: bought }, status: 'waiting' },
    data: { status: 'cancelled', closedAt: now },
  });
  await tx.giftVoucherOrder.updateMany({
    where: { id: { in: bought } },
    data: { buyerName: '—', personId: null },
  });
  await tx.$executeRaw`UPDATE notification SET data = jsonb_set(data, '{customerName}', '"—"')
    WHERE organization_id = ${organizationId}::uuid AND type = 'voucher.order_new'
      AND data->'voucherOrder'->>'id' = ANY(${bought})`;
  await tx.giftVoucher.updateMany({
    where: { person: { email }, location: { organizationId } },
    // Theirs in the app: the note who it is for or who bought it is about them.
    data: { personId: null, recipient: null },
  });
  return ids;
}
