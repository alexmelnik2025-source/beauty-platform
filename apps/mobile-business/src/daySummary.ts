import type { DaySummary } from './api';

type Person = DaySummary['staff'][number] & { payments?: DaySummary['payments'] };

// The endpoint groups tenders across the report. With one specialist, every tender
// belongs to them. With one receipt method, each specialist's receipts use that method.
export function staffPayments(report: DaySummary, person: Person): DaySummary['payments'] {
  if (person.payments) return person.payments;
  if (report.staff.length === 1) return report.payments;
  const receipts = report.payments.filter((p) => p.method !== 'bonus' && p.method !== 'voucher');
  if (receipts.length !== 1 || person.totalGrosze === 0) return [];
  return [{ method: receipts[0]!.method, amountGrosze: person.totalGrosze }];
}

export function salonShare(report: DaySummary) {
  return report.scope === 'location' ? report.ownerShareGrosze : null;
}
