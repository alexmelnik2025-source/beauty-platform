import type { Location } from '../generated/prisma/client';

/**
 * N13: a salon that wrote to its clients before lives as it did until it switches something on
 * itself. From then on (`Location.marketingRules`, never taken back) it sends at most one
 * advertising message in 30 days, within its hours, and "Dawno Cię nie było" counts from the
 * visit. It starts with "Pora wrócić", and with "Dawno" that has no first reminder to follow.
 */
const WATCHED = ['comebackEnabled', 'winbackEnabled', 'rebookReminderDays'] as const;
type Switches = Partial<Pick<Location, (typeof WATCHED)[number]>>;

export function startsMarketingRules(before: Switches, changes: Switches): boolean {
  const off = { comebackEnabled: false, winbackEnabled: false, rebookReminderDays: 0 };
  const from = { ...off, ...before };
  const changed = WATCHED.some((key) => changes[key] !== undefined && changes[key] !== from[key]);
  if (!changed) return false;
  const after = Object.assign(from, JSON.parse(JSON.stringify(changes)) as Switches);
  return after.comebackEnabled || (after.winbackEnabled && after.rebookReminderDays === 0);
}
