import { ApiError, type BusinessApi, type DaySummary, type StaffCommissions } from './api';

export type RatePlan = { wholeMonth: boolean; steps: { fromGrosze: number; percent: number }[] };
export type TeamRatesData = {
  staff: (StaffCommissions['staff'][number] & {
    ratePlan?: RatePlan;
    monthServicesGrosze?: number;
  })[];
};
export type DayMoneyData = Omit<DaySummary, 'staff'> & {
  staff: (DaySummary['staff'][number] & { monthTopUpGrosze?: number })[];
};
type Salon = { orgId: string; locationId: string; role: string };
const reports = (salon: Salon) =>
  '/v1/organizations/' +
  encodeURIComponent(salon.orgId) +
  '/locations/' +
  encodeURIComponent(salon.locationId) +
  '/reports/';

export async function readRates(api: BusinessApi, salon: Salon): Promise<TeamRatesData> {
  try {
    return await api['authed']<TeamRatesData>('GET', reports(salon) + 'rate-steps');
  } catch (e) {
    // Older servers only expose the fixed rates. Never request the team list for a specialist.
    if (salon.role !== 'staff' && e instanceof ApiError && (e.status === 404 || e.status === 501))
      return api.commissions(salon.orgId, salon.locationId);
    throw e;
  }
}

/** The fixed-rate route answers without the steps: keep the ones already read. */
export function keepPlans(saved: StaffCommissions, known: TeamRatesData['staff']): TeamRatesData {
  return {
    staff: saved.staff.map((person) => ({
      ...known.find((row) => row.staffId === person.staffId),
      ...person,
    })),
  };
}

export function saveRates(
  api: BusinessApi,
  salon: Salon,
  id: string,
  change: {
    ratePlan?: RatePlan;
    commissionPercent?: number | null;
    productCommissionPercent?: number;
  },
  hasPlans: boolean,
): Promise<TeamRatesData> {
  if (!change.ratePlan && !hasPlans)
    return api.setCommission(salon.orgId, salon.locationId, id, change);
  return api['authed']<TeamRatesData>(
    'PATCH',
    reports(salon) + 'commissions/' + encodeURIComponent(id),
    change,
  );
}

/** One rule: of services (fixed or by revenue) or of products sold. */
export type RateRule =
  | { ratePlan: RatePlan }
  | { commissionPercent: number | null }
  | { productCommissionPercent: number };

/** Everybody or nobody: `before` is what the owner saw, so a newer rate is never overwritten. */
export function shareRate(
  api: BusinessApi,
  salon: Salon,
  rule: RateRule,
  staff: { staffId: string; before: RateRule }[],
): Promise<TeamRatesData> {
  return api['authed']<TeamRatesData>('PATCH', reports(salon) + 'commissions', { rule, staff });
}

export function readDayMoney(api: BusinessApi, salon: Salon, date: string) {
  return api['authed']<DayMoneyData>(
    'GET',
    reports(salon) + 'day-summary?date=' + encodeURIComponent(date) + '&withSteps=1',
  );
}
