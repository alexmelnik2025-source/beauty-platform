import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import { DEFAULT_CURRENCY } from '../common/currency';
import type { LoyaltyAccount, LoyaltyTransaction, Prisma } from '../generated/prisma/client';

type Db = Prisma.TransactionClient;

/**
 * Owner 01.01.2027: bonuses are in the currency of the branch the client visits, 1 bonus = 1 unit
 * of it. A client has one account per currency; they are never added up or converted. These are
 * the currencies a company works in: zloty first, then by the age of the branch.
 */
export async function bonusCurrencies(db: Db, organizationId: string): Promise<string[]> {
  const branches = await db.location.findMany({
    where: { organizationId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { currency: true },
  });
  const all = [...new Set(branches.map((l) => l.currency))];
  all.sort((a, b) => Number(b === 'PLN') - Number(a === 'PLN'));
  return all.length ? all : [DEFAULT_CURRENCY];
}

/** The branch (oldest first) that speaks for an account: of its currency, otherwise the oldest. */
export const bonusBranch = <L extends { currency: string }>(
  branches: L[],
  currency: string,
): L | undefined => branches.find((l) => l.currency === currency) ?? branches[0];

type Used = Pick<LoyaltyAccount, 'currency' | 'balance'> & {
  transactions: Pick<LoyaltyTransaction, 'id'>[];
};

/**
 * A client's accounts to show, the main one first: zloty, then the company's own currencies, then
 * those it no longer works in. The main one also fills the fields that older apps read. Without
 * any use of bonuses yet it is the company's first currency, with no account.
 */
export function shownAccounts<A extends Used>(
  accounts: A[],
  currencies: string[],
): { currency: string; account?: A }[] {
  const used = accounts.filter((a) => a.balance > 0 || a.transactions.length > 0);
  const place = (currency: string) => {
    if (currency === 'PLN') return -1;
    const at = currencies.indexOf(currency);
    return at < 0 ? currencies.length : at;
  };
  used.sort((a, b) => place(a.currency) - place(b.currency));
  return used.length
    ? used.map((account) => ({ currency: account.currency, account }))
    : [{ currency: currencies[0]! }];
}

/**
 * The account a manual correction or an exchange works with: the currency the person chose, or,
 * for an app that does not say it, the one its card shows.
 */
export async function chosenCurrency(
  db: Db,
  program: { id: string; organizationId: string },
  customerId: string,
  asked: string | undefined,
): Promise<string> {
  const [currencies, accounts] = await Promise.all([
    bonusCurrencies(db, program.organizationId),
    db.loyaltyAccount.findMany({
      where: { programId: program.id, customerId },
      select: {
        currency: true,
        balance: true,
        transactions: { take: 1, select: { id: true } },
      },
    }),
  ]);
  if (!asked) return shownAccounts(accounts, currencies)[0]!.currency;
  if (currencies.includes(asked) || accounts.some((a) => a.currency === asked)) return asked;
  const message = 'No branch of the company works in this currency';
  throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', message, [
    { path: 'currency', message },
  ]);
}
