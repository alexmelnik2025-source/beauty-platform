import type { BusinessApi, SalonReport, StaffCommissions } from './api';
import { moneyLocale } from './money';
import { addDays, isScheduleDate } from './day';
import { rateFields } from './commissions';
import { OfflineError } from './network';

/** Periods of the "Raporty" screen (task 15), in the salon's own dates. */
export const REPORT_PERIODS = ['today', 'thisMonth', 'year', 'custom'] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number] | 'lastMonth' | 'last30';

/** The first and last day of a period; "today" is the salon's local date. */
export function reportRange(
  period: Exclude<ReportPeriod, 'custom'>,
  today: string,
): { from: string; to: string } {
  const monthStart = `${today.slice(0, 8)}01`;
  if (period === 'today') return { from: today, to: today };
  if (period === 'year') return { from: today.slice(0, 4) + '-01-01', to: today };
  if (period === 'lastMonth') {
    const lastEnd = addDays(monthStart, -1);
    return { from: `${lastEnd.slice(0, 8)}01`, to: lastEnd };
  }
  if (period === 'last30') return { from: addDays(today, -29), to: today };
  return { from: monthStart, to: today };
}

/** Share of online bookings among visits that were not cancelled, in whole percent. */
export function onlineShare(totals: {
  visits: number;
  online: number;
  cancelledByClient: number;
  cancelledBySalon: number;
}): number {
  const kept = totals.visits - totals.cancelledByClient - totals.cancelledBySalon;
  return kept > 0 ? Math.round((totals.online * 100) / kept) : 0;
}

/** Task 32: "+12%" / "−5%" against the days before; null when there is nothing to compare. */
export function change(now: number, before: number): string | null {
  if (before <= 0) return null;
  const percent = Math.round((Math.abs(now - before) * 100) / before);
  if (!Number.isFinite(percent) || percent === 0) return null;
  return `${now > before ? '+' : '−'}${percent}%`;
}

const INTL_LOCALE = {
  pl: 'pl-PL',
  uk: 'uk-UA',
  ru: 'ru-RU',
  en: 'en-GB',
  lt: 'lt-LT',
  de: 'de-DE',
  fr: 'fr-FR',
  es: 'es-ES',
  it: 'it-IT',
  pt: 'pt-PT',
  lv: 'lv-LV',
  et: 'et-EE',
  cs: 'cs-CZ',
  sk: 'sk-SK',
  nl: 'nl-NL',
  ro: 'ro-RO',
  bg: 'bg-BG',
  hr: 'hr-HR',
  sl: 'sl-SI',
  da: 'da-DK',
  sv: 'sv-SE',
  fi: 'fi-FI',
  el: 'el-GR',
  hu: 'hu-HU',
} as const;

/** Reuse the currency formatter for every amount in a report. */
export function reportMoney(currency: string, locale: keyof typeof INTL_LOCALE) {
  if (typeof currency !== 'string' || !/^[A-Za-z]{3}$/.test(currency)) return () => '—';
  const formatter = new Intl.NumberFormat(moneyLocale(currency, INTL_LOCALE[locale]), {
    style: 'currency',
    currency,
    // Salon amounts are in hundredths even for currencies Intl rounds to whole units.
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return (grosze: number) => {
    if (!Number.isFinite(grosze)) return '—';
    // At very large totals even an integer number of grosze can lose a cent when divided by 100.
    if (Number.isSafeInteger(grosze) && Math.abs(grosze) >= 2 ** 52) {
      const cents = grosze % 100;
      const whole = (grosze - cents) / 100;
      if (!cents) return formatter.format(whole);
      // The supported locales use Latin digits. Replace only the trailing fractional zeros.
      const fraction = String(Math.abs(cents)).padStart(2, '0');
      return formatter.format(whole).replace(/0+(?=\D*$)/, fraction);
    }
    return formatter.format(grosze / 100);
  };
}

/** Monday … Sunday (ISO 1–7) in the app's language; 2026-11-02 was a Monday. */
export function weekdayLong(weekday: number, locale: keyof typeof INTL_LOCALE): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: 'UTC', weekday: 'long' }).format(
    new Date(Date.UTC(2026, 10, 1 + weekday)),
  );
}

const dayFormats: Partial<Record<keyof typeof INTL_LOCALE, Intl.DateTimeFormat>> = {};

/** Task 356: a day of the period, short — "pon. 3 lis" / "Mon, 3 Nov" — in the app's language. */
export function shortDay(date: string, locale: keyof typeof INTL_LOCALE): string {
  if (!isScheduleDate(date)) return '—';
  const format = (dayFormats[locale] ??= new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }));
  return format.format(new Date(date));
}

export interface DayBar {
  date: string;
  completed: number;
  revenueGrosze: number;
  /** Bar length, 0–1 of the best day's revenue. */
  share: number;
  /** The day with the most revenue (the first one on a tie). */
  best: boolean;
}

/**
 * Task 356: "Dzień po dniu" — every day of the period with its revenue and visits, bars scaled
 * to the best day (as "Dzień po dniu" in the cabinet). Empty when the period earned nothing.
 */
export function dayBars(
  days: readonly { date: string; completed: number; revenueGrosze: number }[],
): DayBar[] {
  const max = Math.max(0, ...days.map((d) => d.revenueGrosze));
  if (days.every((d) => d.completed === 0 && d.revenueGrosze === 0)) return [];
  const bestIndex = max > 0 ? days.findIndex((d) => d.revenueGrosze === max) : -1;
  return days.map((d, i) => ({
    date: d.date,
    completed: d.completed,
    revenueGrosze: d.revenueGrosze,
    share: max > 0 ? Math.max(0, d.revenueGrosze) / max : 0,
    best: i === bestIndex,
  }));
}

const starFormats: Partial<Record<keyof typeof INTL_LOCALE, Intl.NumberFormat>> = {};

/** Task 213: average stars with one decimal in the app's language — "4,5" / "4.5". */
export function starsText(average: number, locale: keyof typeof INTL_LOCALE): string {
  const format = (starFormats[locale] ??= new Intl.NumberFormat(INTL_LOCALE[locale], {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }));
  return format.format(average);
}

/** Task 216: the busiest hours of the week, most visits first (then earlier in the week). */
export function peakHours<T extends { weekday: number; hour: number; visits: number }>(
  cells: T[],
  count = 3,
): T[] {
  return [...cells]
    .sort((a, b) => b.visits - a.visits || a.weekday - b.weekday || a.hour - b.hour)
    .slice(0, count);
}

export function reportDays(from: string, to: string) {
  if (!isScheduleDate(from) || !isScheduleDate(to) || from > to) return 0;
  return 1 + (Date.parse(to) - Date.parse(from)) / 86_400_000;
}

export function reportPointInRange(key: string, from: string, to: string, monthly: boolean) {
  if (typeof key !== 'string') return false;
  if (monthly) {
    return isScheduleDate(key + '-01') && key >= from.slice(0, 7) && key <= to.slice(0, 7);
  }
  return isScheduleDate(key) && key >= from && key <= to;
}

export function reportGranularity(period: ReportPeriod, from: string, to: string) {
  return period === 'year' || reportDays(from, to) > 62 ? 'month' : 'day';
}

export function reportAmounts(
  report: Pick<SalonReport, 'scope' | 'ownerEarningsGrosze'> & {
    totals: Pick<SalonReport['totals'], 'revenueGrosze'>;
    products: Pick<SalonReport['products'], 'totalGrosze'>;
    payouts: Pick<SalonReport['payouts'][number], 'payoutGrosze'>[];
  },
) {
  return {
    turnover: report.totals.revenueGrosze + report.products.totalGrosze,
    owner: report.scope === 'own' ? null : report.ownerEarningsGrosze,
    payout: report.payouts.reduce((sum, row) => sum + row.payoutGrosze, 0),
  };
}

// A lost PUT response does not tell us whether the server applied the rates.
// Reconcile before another write, including when the user edited the draft again.
export function reportCommissionApi(api: BusinessApi, today: string): BusinessApi {
  const scoped: BusinessApi = Object.create(api);
  let list: StaffCommissions | undefined;
  const uncertain = new Set<string>();
  scoped.commissions = async (org, location) => {
    list = await api.commissions(org, location);
    return list;
  };
  scoped.setCommission = async (org, location, staff, change) => {
    const key = JSON.stringify([org, location, staff]);
    if (uncertain.has(key)) {
      const rates =
        change !== null && typeof change === 'object' ? change : { commissionPercent: change };
      const previous = list?.staff.find((person) => person.staffId === staff);
      if (
        list &&
        previous &&
        previous.productCommissionPercent === undefined &&
        rates.productCommissionPercent === undefined
      ) {
        // Legacy service-only reports expose the current rate on the specialist row.
        const report = await api.report(org, location, today, today);
        const row = report.staff.find((person) => person.id === staff);
        if (row && row.commissionPercent === rates.commissionPercent) {
          uncertain.delete(key);
          list = {
            staff: list.staff.map((person) =>
              person === previous
                ? { ...person, commissionPercent: row.commissionPercent }
                : person,
            ),
          };
          return list;
        }
      } else {
        const current = await scoped.commissions(org, location);
        const row = current.staff.find((person) => person.staffId === staff);
        if (
          row &&
          rateFields.every((field) => rates[field] === undefined || rates[field] === row[field])
        ) {
          uncertain.delete(key);
          return current;
        }
      }
    }
    try {
      list = await api.setCommission(org, location, staff, change);
      uncertain.delete(key);
      return list;
    } catch (error) {
      if (error instanceof OfflineError || error instanceof TypeError) uncertain.add(key);
      throw error;
    }
  };
  return scoped;
}
