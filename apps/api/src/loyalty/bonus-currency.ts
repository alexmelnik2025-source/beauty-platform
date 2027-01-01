import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import { DEFAULT_CURRENCY } from '../common/currency';
import type { Prisma } from '../generated/prisma/client';

type Db = Prisma.TransactionClient;

/**
 * The one currency of a company's salon bonuses (owner 01.01.2027): 1 bonus = 1 unit of it. The
 * program and a client's balance are shared by all branches, so they never mix currencies: zloty
 * when any branch works in zloty, otherwise the currency of the oldest branch. Bonuses are earned
 * and spent only in branches of this currency.
 */
export async function bonusCurrency(db: Db, organizationId: string): Promise<string> {
  return pick(await branches(db, organizationId)) ?? DEFAULT_CURRENCY;
}

const branches = (db: Db, organizationId: string) =>
  db.location.findMany({
    where: { organizationId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, currency: true },
  });

const pick = (locations: { currency: string }[]): string | undefined =>
  (locations.find((l) => l.currency === 'PLN') ?? locations[0])?.currency;

/** Whether visits of this place earn and take the company's bonuses. */
export async function usesBonuses(
  db: Db,
  place: { organizationId: string; currency: string },
): Promise<boolean> {
  return place.currency === (await bonusCurrency(db, place.organizationId));
}

/**
 * Called once a branch is added (`from` null) or has another currency, before the commit. A balance of 20 zł must not silently
 * become 20 €: while clients hold bonuses, or a friend's booking promises some, a change that would
 * give the bonuses another currency is refused. The rows are locked in the order the ledger takes
 * them, so a payment at the same moment is either seen here or sees the new currency.
 */
export async function assertBonusCurrencyKept(
  tx: Db,
  organizationId: string,
  changed: { locationId: string; from: string | null },
): Promise<void> {
  const [program] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM loyalty_program WHERE organization_id = ${organizationId}::uuid FOR UPDATE`;
  if (!program) return;
  const now = await branches(tx, organizationId);
  const before = pick(
    now.flatMap((l) =>
      l.id !== changed.locationId ? [l] : changed.from ? [{ currency: changed.from }] : [],
    ),
  );
  if (!before || before === pick(now)) return;
  const accounts = await tx.$queryRaw<{ balance: number }[]>`
    SELECT balance FROM loyalty_account WHERE program_id = ${program.id}::uuid ORDER BY id FOR UPDATE`;
  const promised = await tx.appointment.count({
    where: {
      location: { organizationId },
      status: { in: ['confirmed', 'completed'] },
      paidAt: null,
      referralRewardGrosze: { gt: 0 },
    },
  });
  if (!promised && accounts.every((a) => a.balance === 0)) return;
  throw new AppException(
    HttpStatus.CONFLICT,
    'BONUS_CURRENCY_IN_USE',
    `Clients hold salon bonuses in ${before}: this change would turn them into ${pick(now)}`,
  );
}
