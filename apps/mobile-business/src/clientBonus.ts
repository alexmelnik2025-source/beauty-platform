import { ApiError, type LoyaltyAccount, type LoyaltyReward } from './api';
import type { Dictionary } from './i18n';
import { sortedRewards } from './loyalty';

/**
 * Task 340: "Program lojalnościowy" in the client card of the business app (owners and managers;
 * in the cabinet — "Bonusy" of the client card, task 10b): exchange stamps or points for a reward
 * (the client gets a coupon), cancel an unused coupon (the stamps or points come back), a manual
 * change with a reason, and the client's latest operations. The server checks the role, the
 * balance and the program; here only what the form needs. Tested in Vitest
 * (test/clientBonus.test.ts).
 */

export type AdjustProblem = 'points' | 'reason';

/** "+5" or "-3" and a reason of 3–500 characters (the server's limits). */
export function parseAdjustment(
  points: string,
  reason: string,
): { ok: true; points: number; reason: string } | { ok: false; problem: AdjustProblem } {
  const raw = points.trim().replace('−', '-');
  // Only remove spaces after validating the sign and thousands grouping.
  const valid =
    /^(?:[+-][ \u00a0\u202f]?)?(?:\d+|\d{1,3}[ \u00a0\u202f]\d{3})(?:[.,]\d{1,2})?$/.test(raw);
  const n = valid ? Number(raw.replace(/\s/g, '').replace(',', '.')) : NaN;
  if (!Number.isFinite(n) || n === 0 || n < -100_000 || n > 100_000) {
    return { ok: false, problem: 'points' };
  }
  const why = reason.trim();
  if (why.length < 3 || why.length > 500) return { ok: false, problem: 'reason' };
  return { ok: true, points: n, reason: why };
}

/** Rewards the client can take now: enough stamps or points (cheaper first, as in the catalogue). */
export function rewardChoices(
  account: Pick<LoyaltyAccount, 'balance'>,
  rewards: LoyaltyReward[],
): { reward: LoyaltyReward; enough: boolean }[] {
  if (!Array.isArray(rewards)) return [];
  const offers = rewards.filter(
    (r) =>
      r != null &&
      typeof r.id === 'string' &&
      r.id.trim().length > 0 &&
      typeof r.name === 'string' &&
      r.name.trim().length > 0 &&
      (r.kind !== 'discount_percent' ||
        (r.discountPercent !== null &&
          Number.isInteger(r.discountPercent) &&
          r.discountPercent >= 1 &&
          r.discountPercent <= 100)) &&
      Number.isInteger(r.cost) &&
      r.cost >= 1 &&
      r.cost <= 100_000 &&
      Number.isInteger(r.sortOrder),
  );
  return sortedRewards(offers).map((reward) => ({
    reward,
    enough: Number.isSafeInteger(account?.balance) && account.balance >= reward.cost,
  }));
}

/** Coupons that can still be cancelled: active and not past their last day. */
export function cancellableCoupons(
  account: Pick<LoyaltyAccount, 'coupons'>,
  now = new Date(),
): LoyaltyAccount['coupons'] {
  if (!Array.isArray(account?.coupons)) return [];
  return account.coupons.filter(
    (c) =>
      c?.status === 'active' &&
      typeof c.id === 'string' &&
      c.id.trim() &&
      typeof c.code === 'string' &&
      c.code.trim() &&
      Number.isSafeInteger(c.version) &&
      c.version > 0 &&
      (c.expiresAt === null ||
        (typeof c.expiresAt === 'string' && Date.parse(c.expiresAt) > now.getTime())),
  );
}

/** The card is worth showing to an owner or a manager when the program is on or something is there. */
export function showBonusCard(
  account: Pick<LoyaltyAccount, 'balance' | 'lifetimeEarned' | 'coupons' | 'transactions'>,
  programEnabled: boolean,
): boolean {
  // The card reads transaction IDs for adjustments and formats recent dates directly.
  if (
    !Array.isArray(account?.transactions) ||
    account.transactions.some(
      (entry, index) =>
        typeof entry?.id !== 'string' ||
        !entry.id.trim() ||
        (index < 10 && !Number.isFinite(Date.parse(entry.createdAt))),
    )
  )
    return false;
  return (
    programEnabled ||
    (Number.isFinite(account.balance) && account.balance > 0) ||
    (Number.isFinite(account.lifetimeEarned) && account.lifetimeEarned > 0) ||
    (Array.isArray(account.coupons) && account.coupons.length > 0) ||
    account.transactions.length > 0
  );
}

/** What went wrong, in words: not enough, the program is off, the coupon is already used. */
export function bonusErrorText(error: unknown, t: Dictionary): string | null {
  if (!(error instanceof ApiError)) return null;
  const b = t.clients.bonus;
  if (error.code === 'LOYALTY_NOT_ENOUGH') return b.notEnough;
  if (error.code === 'LOYALTY_DISABLED') return b.disabled;
  if (error.code === 'COUPON_NOT_ACTIVE' || error.code === 'VERSION_CONFLICT') return b.changed;
  return null;
}

export type AdjustmentCheck = {
  ids: string[];
  balance: number;
  points: number;
  reason: string;
};

export function checkAdjustment(before: AdjustmentCheck, account: LoyaltyAccount) {
  if (!Number.isFinite(account?.balance) || !Array.isArray(account.transactions)) return 'unknown';
  if (account.transactions.some((entry) => typeof entry?.id !== 'string' || !entry.id.trim()))
    return 'unknown';
  const known = new Set(before.ids);
  // Repeated rows can mask a missing transaction even when the lengths match.
  if (
    known.size !== before.ids.length ||
    new Set(account.transactions.map((entry) => entry.id)).size !== account.transactions.length
  )
    return 'unknown';
  const added = account.transactions.filter((entry) => !known.has(entry.id));
  const matches = added.filter(
    (entry) =>
      entry.type === 'adjust' && entry.points === before.points && entry.note === before.reason,
  );
  if (matches.length === 1) return 'applied';
  if (
    !added.length &&
    before.balance === account.balance &&
    before.ids.length === account.transactions.length
  )
    return 'unchanged';
  return 'unknown';
}
