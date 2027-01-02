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

function validPercent(value: number) {
  return typeof value === 'number' && Number.isInteger(value * 10) && value >= 0 && value <= 100;
}

export function validRatePlan(plan: RatePlan) {
  const { wholeMonth, steps } = plan;
  return (
    typeof wholeMonth === 'boolean' &&
    Array.isArray(steps) &&
    steps.length >= 2 &&
    steps.every(
      (step, i) =>
        Number.isInteger(step?.fromGrosze) &&
        step.fromGrosze <= 2147483647 &&
        validPercent(step.percent) &&
        (i === 0
          ? step.fromGrosze === 0
          : step.fromGrosze > steps[i - 1]!.fromGrosze && step.percent > steps[i - 1]!.percent),
    )
  );
}

// Never let an incomplete plan become an editable fixed rate or an empty editor.
function checkedRates(data: TeamRatesData, serviceOnly = false): TeamRatesData {
  if (!Array.isArray(data?.staff)) throw new ApiError(502, 'Missing staff rates');
  const ids = new Set<string>();
  for (const row of data.staff) {
    if (
      typeof row?.staffId !== 'string' ||
      !row.staffId.trim() ||
      ids.has(row.staffId) ||
      typeof row.displayName !== 'string' ||
      typeof row.active !== 'boolean' ||
      (row.commissionPercent !== null && !validPercent(row.commissionPercent)) ||
      !(
        validPercent(row.productCommissionPercent) ||
        (serviceOnly && row.productCommissionPercent === undefined)
      )
    )
      throw new ApiError(502, 'Invalid staff rates');
    ids.add(row.staffId);
    if (
      row.ratePlan !== undefined &&
      (!row.ratePlan ||
        !validRatePlan(row.ratePlan) ||
        row.commissionPercent !== row.ratePlan.steps[0]!.percent)
    )
      throw new ApiError(502, 'Invalid commission steps');
  }
  return data;
}

// A partial acknowledgement must trigger the editor's existing re-read.
function checkedSave(data: TeamRatesData, ids: string[], stepped: boolean) {
  const rates = checkedRates(data);
  const saved = new Map(rates.staff.map((row) => [row.staffId, row]));
  for (const id of ids) {
    const row = saved.get(id);
    if (!row || (stepped && !row.ratePlan)) throw new ApiError(502, 'Missing saved rates');
  }
  return rates;
}

export async function readRates(api: BusinessApi, salon: Salon): Promise<TeamRatesData> {
  try {
    return await api['authed']<TeamRatesData>('GET', reports(salon) + 'rate-steps').then(
      checkedRates,
    );
  } catch (e) {
    // Older servers only expose the fixed rates, the oldest ones without product rates. Never request the team list for a specialist.
    if (salon.role !== 'staff' && e instanceof ApiError && (e.status === 404 || e.status === 501))
      return api
        .commissions(salon.orgId, salon.locationId)
        .then((data) => checkedRates(data, true));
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
    return api
      .setCommission(salon.orgId, salon.locationId, id, change)
      .then((data) => checkedSave(data, [id], false));
  return api['authed']<TeamRatesData>(
    'PATCH',
    reports(salon) + 'commissions/' + encodeURIComponent(id),
    change,
  ).then((data) => checkedSave(data, [id], !!change.ratePlan));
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
  return api['authed']<TeamRatesData>('PATCH', reports(salon) + 'commissions', {
    rule,
    staff,
  }).then((data) =>
    checkedSave(
      data,
      staff.map((row) => row.staffId),
      'ratePlan' in rule,
    ),
  );
}

export function readDayMoney(api: BusinessApi, salon: Salon, date: string) {
  return api['authed']<DayMoneyData>(
    'GET',
    reports(salon) + 'day-summary?date=' + encodeURIComponent(date) + '&withSteps=1',
  );
}
