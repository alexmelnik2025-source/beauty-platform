import type { DailyReport, DailyReportSection, DailyReportSettings } from './api';

/** In the order of the report. */
export const dailySections = [
  'money',
  'visits',
  'products',
  'unclosed',
  'till',
  'tomorrow',
] as const satisfies readonly DailyReportSection[];

/** What the person changes before "Zapisz"; `granted`: who else gets the report, by membership. */
export type DailyEdits = Partial<
  Pick<DailyReportSettings, 'enabled' | 'email' | 'sendTime' | 'sections'>
>;
export type Recipient = { id: string; name: string; settings: DailyReportSettings };

const wholeNumber = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;

/** Never show a missing amount as zero. */
export function validReport(report: DailyReport): boolean {
  const { money, visits, products, unclosed, till, tomorrow } = report ?? {};
  return (
    typeof report?.date === 'string' &&
    typeof report.currency === 'string' &&
    (!money ||
      (Number.isSafeInteger(money.revenueGrosze) &&
        (money.planGrosze == null || wholeNumber(money.planGrosze)) &&
        wholeNumber(money.occupancyPercent))) &&
    (!visits ||
      [visits.total, visits.completed, visits.noShow, visits.cancelled].every(wholeNumber)) &&
    (!products || (wholeNumber(products.quantity) && Number.isSafeInteger(products.totalGrosze))) &&
    (!unclosed || (wholeNumber(unclosed.total) && Array.isArray(unclosed.visits))) &&
    (!till || typeof till.closed === 'boolean') &&
    (!tomorrow || (wholeNumber(tomorrow.visits) && wholeNumber(tomorrow.occupancyPercent)))
  );
}

export function validDailySettings(settings: DailyReportSettings): boolean {
  return (
    wholeNumber(settings?.version) &&
    typeof settings.enabled === 'boolean' &&
    typeof settings.email === 'boolean' &&
    typeof settings.granted === 'boolean' &&
    (settings.sendTime === null || typeof settings.sendTime === 'string') &&
    Array.isArray(settings.sections)
  );
}

/** How much of the salon's plan was earned; null while the salon has no plan. */
export function planPercent(money: NonNullable<DailyReport['money']>): number | null {
  const plan = money.planGrosze;
  return plan ? Math.round((money.revenueGrosze / plan) * 100) : null;
}

/** The list with one point more or less, in the order of the report. The last one stays. */
export function toggleSection(
  sections: readonly DailyReportSection[],
  key: DailyReportSection,
): DailyReportSection[] | null {
  const next = dailySections.filter((s) =>
    s === key ? !sections.includes(s) : sections.includes(s),
  );
  return next.length ? next : null;
}

/** Only what differs from the saved settings is sent. */
export function changedSettings(saved: DailyReportSettings, edits: DailyEdits): DailyEdits {
  return Object.fromEntries(
    Object.entries(edits).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(saved[key as keyof DailyEdits]),
    ),
  );
}
