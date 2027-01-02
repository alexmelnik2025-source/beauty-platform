import { analysisAmount } from './analysis';
import { intlLocale } from './american';
import type { Locale, SalonDayPlan, SalonPlanSettings, SavePlanSettings } from './api';
import { amountDigits, isScheduleDate } from './day';
import { fill } from './i18n';
import { salonPlanWords } from './salonPlanWords';
import { parseTip, tipInput } from './tip';

/** N34: the plan of the day and the goals the owner sets for it. Money stays in hundredths. */

export type PlanFigures = Pick<
  SalonDayPlan['staff'][number],
  'targetGrosze' | 'bookedGrosze' | 'earnedGrosze'
>;

const whole = (value: unknown) => Number.isSafeInteger(value);
const money = (row: PlanFigures) =>
  (row.targetGrosze === null || (whole(row.targetGrosze) && row.targetGrosze >= 0)) &&
  whole(row.bookedGrosze) &&
  whole(row.earnedGrosze);

export function validDayPlan(plan: SalonDayPlan, date: string): boolean {
  return (
    plan?.date === date &&
    typeof plan.visible === 'boolean' &&
    typeof plan.currency === 'string' &&
    money(plan) &&
    Array.isArray(plan.staff) &&
    plan.staff.every((row) => typeof row?.id === 'string' && money(row))
  );
}

/** The figures of the calendar on the screen: one specialist's or the whole salon's. */
export function planFigures(plan: SalonDayPlan, staffId?: string | null): PlanFigures | null {
  if (!plan.visible) return null;
  const row = staffId ? plan.staff.find((person) => person.id === staffId) : plan;
  return row?.targetGrosze ? row : null;
}

/** The number of analysisAmount() without the currency, grouped the same way. */
export const bareAmount = (grosze: number, locale: Locale) =>
  new Intl.NumberFormat(intlLocale(locale), amountDigits(grosze))
    .format(grosze / 100)
    .replace(/^(\d)(\d{3})(?=\D|$)/, '$1\u00a0$2');

/** "2 200 z 4 500 zł": what is earned by now, or booked when the day is still ahead. */
export function planProgress(
  plan: SalonDayPlan,
  figures: PlanFigures,
  today: string,
  locale: Locale,
): string {
  const done = plan.date > today ? figures.bookedGrosze : figures.earnedGrosze;
  return fill(salonPlanWords[locale].of, {
    done: bareAmount(done, locale),
    plan: analysisAmount(figures.targetGrosze ?? 0, plan.currency, locale),
  });
}

/** How much is still to be booked; 0 = the goal is there, null = nothing to compare with. */
export const planMissing = (row: PlanFigures): number | null =>
  row.targetGrosze ? Math.max(0, row.targetGrosze - row.bookedGrosze) : null;

/** Percent of the bar: earned on top of booked, both against the goal (or more, when exceeded). */
export function planBar(row: PlanFigures): { earned: number; booked: number } {
  const all = Math.max(row.targetGrosze ?? 0, row.bookedGrosze, 1);
  const part = (amount: number) => Math.max(0, Math.min(100, Math.floor((amount * 100) / all)));
  return { earned: part(row.earnedGrosze), booked: part(row.bookedGrosze) };
}

export const PLAN_AMOUNT_MAX = 10_000_000;

export type PlanForm = {
  from: string;
  fullDayMinutes: number;
  /** null: the salon has no goal. */
  amount: number | null;
  /** Only the specialists with a goal of their own. */
  staff: Record<string, number>;
  seesOwn: boolean;
  seesAll: boolean;
};

export function validPlanSettings(data: SalonPlanSettings): boolean {
  const amount = (value: number | null) => value === null || (whole(value) && value >= 0);
  return (
    whole(data?.version) &&
    isScheduleDate(data.today) &&
    isScheduleDate(data.from) &&
    whole(data.fullDayMinutes) &&
    data.fullDayMinutes > 0 &&
    amount(data.amountGrosze) &&
    Array.isArray(data.staff) &&
    data.staff.every((row) => typeof row?.id === 'string' && amount(row.amountGrosze)) &&
    typeof data.staffSeesOwn === 'boolean' &&
    typeof data.staffSeesAll === 'boolean'
  );
}

/** A change is always from today on or later: the days that were keep their goal. */
export function planForm(data: SalonPlanSettings): PlanForm {
  return {
    from: data.from > data.today ? data.from : data.today,
    fullDayMinutes: data.fullDayMinutes,
    amount: data.amountGrosze,
    staff: Object.fromEntries(
      data.staff.flatMap((row) => (row.amountGrosze === null ? [] : [[row.id, row.amountGrosze]])),
    ),
    seesOwn: data.staffSeesOwn,
    seesAll: data.staffSeesAll,
  };
}

export function planChanged(data: SalonPlanSettings, form: PlanForm): boolean {
  const saved = planForm(data);
  return (
    saved.from !== form.from ||
    saved.fullDayMinutes !== form.fullDayMinutes ||
    saved.amount !== form.amount ||
    saved.seesOwn !== form.seesOwn ||
    saved.seesAll !== form.seesAll ||
    data.staff.some((row) => saved.staff[row.id] !== form.staff[row.id])
  );
}

export const planBody = (data: SalonPlanSettings, form: PlanForm): SavePlanSettings => ({
  version: data.version,
  from: form.from,
  fullDayMinutes: form.fullDayMinutes,
  amountGrosze: form.amount,
  staff: data.staff.flatMap(({ id }) => {
    const amountGrosze = form.staff[id];
    return amountGrosze === undefined ? [] : [{ id, amountGrosze }];
  }),
  staffSeesOwn: form.seesOwn,
  staffSeesAll: form.seesAll,
});

/** "1000", "1 000,50"; an empty field is no goal. undefined = not an amount. */
export function parsePlanAmount(text: string): number | null | undefined {
  return text.trim() === '' ? null : (parseTip(text) ?? undefined);
}

export const planAmountInput = (amount: number | null | undefined) =>
  amount === 0 ? '0' : tipInput(amount);

/** Half of a full day, for the example under it: whole quarters of an hour. */
export const shorterDay = (fullDayMinutes: number) =>
  Math.max(30, Math.round(fullDayMinutes / 2 / 15) * 15);
export const shorterGoal = (form: PlanForm) =>
  Math.round(((form.amount ?? 0) * shorterDay(form.fullDayMinutes)) / form.fullDayMinutes);
