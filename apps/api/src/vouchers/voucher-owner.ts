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

/** The salon erases the client's data: its vouchers leave the account, and stay valid by code. */
export async function unlinkVouchers(tx: Tx, email: string, organizationId: string): Promise<void> {
  await tx.giftVoucher.updateMany({
    where: { person: { email }, location: { organizationId } },
    data: { personId: null },
  });
}
