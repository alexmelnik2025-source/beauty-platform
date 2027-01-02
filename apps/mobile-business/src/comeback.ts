import type { Location } from './api';

/**
 * N13 "Pora wrócić": a message with three free times after the client's usual break. No React
 * Native here — tested in Vitest (test/n13-comeback.test.ts). The server checks the same limits.
 */
export interface ComebackForm {
  on: boolean;
  /** After the client's own rhythm. */
  habit: boolean;
  /** After a number of days, for clients with one or two visits. */
  fixed: boolean;
  days: string;
  from: number;
  to: number;
}

export interface ComebackChanges {
  comebackEnabled?: boolean;
  comebackHabit?: boolean;
  comebackDays?: number;
  marketingFromHour?: number;
  marketingToHour?: number;
}
export type ComebackProblem = 'choose' | 'days';

export const COMEBACK_DAYS = [28, 35, 42] as const;

const saved = (location: Location) => ({
  comebackEnabled: location.comebackEnabled ?? false,
  comebackHabit: location.comebackHabit ?? true,
  comebackDays: location.comebackDays ?? 35,
  marketingFromHour: location.marketingFromHour ?? 10,
  marketingToHour: location.marketingToHour ?? 19,
});

export function comebackForm(location: Location): ComebackForm {
  const now = saved(location);
  return {
    on: now.comebackEnabled,
    habit: now.comebackHabit,
    fixed: now.comebackDays > 0,
    days: String(now.comebackDays || 35),
    from: now.marketingFromHour,
    to: now.marketingToHour,
  };
}

/** Only what changed; switched off, the rest of the sheet stays as it was. */
export function comebackChanges(
  location: Location,
  form: ComebackForm,
): { changes: ComebackChanges } | { problem: ComebackProblem } {
  const now = saved(location);
  if (!form.on) return { changes: now.comebackEnabled ? { comebackEnabled: false } : {} };
  if (!form.habit && !form.fixed) return { problem: 'choose' };
  const days = Number(form.days.trim());
  if (form.fixed && (!/^\d+$/.test(form.days.trim()) || days < 7 || days > 365))
    return { problem: 'days' };
  const next = {
    comebackEnabled: true,
    comebackHabit: form.habit,
    comebackDays: form.fixed ? days : 0,
    marketingFromHour: form.from,
    marketingToHour: form.to,
  };
  return {
    changes: Object.fromEntries(
      Object.entries(next).filter(([key, value]) => now[key as keyof typeof now] !== value),
    ),
  };
}
