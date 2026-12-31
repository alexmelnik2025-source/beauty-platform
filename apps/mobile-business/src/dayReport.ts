import {
  ApiError,
  type BusinessApi,
  type Locale,
  type DayReport as FullReport,
  type DayNet,
} from './api';
import { counted, servedText } from './screens/dayReportWords';
import { readDayNet } from './dayNet';
import { dayMoney, staffPayments } from './daySummary';
import { readDayMoney, type DayMoneyData } from './rateStepsApi';

/** An older server tells neither the people nor the single visits: null = not known. */
type Known<T, K extends keyof T> = Omit<T, K> & { [P in K]: T[P] | null };
export type ReportPerson = Known<FullReport['staff'][number], 'clients' | 'rows'>;
export type ReportSale = Known<NonNullable<FullReport['sale']>, 'quantity' | 'rows'>;
export type ReportRow = FullReport['staff'][number]['rows'][number];
export type ReportPart = Pick<
  ReportPerson,
  | 'revenueGrosze'
  | 'payments'
  | 'vatGrosze'
  | 'purchaseCostGrosze'
  | 'productsWithoutCost'
  | 'netGrosze'
>;
export type DayReport = Omit<FullReport, 'clients' | 'staff' | 'sale'> & {
  clients: number | null;
  staff: ReportPerson[];
  sale: ReportSale | null;
};

export const knownCount = (n: number | null): n is number =>
  n != null && Number.isSafeInteger(n) && n >= 0;

export function reportCounts(
  { clients, services }: Pick<DayReport, 'clients' | 'services'>,
  locale: Locale,
) {
  if (knownCount(services))
    return servedText({ clients: knownCount(clients) ? clients : null, services }, locale);
  return knownCount(clients) ? counted(clients, 'clientForms', locale) : '';
}

const unknownPart = {
  vatGrosze: null,
  purchaseCostGrosze: null,
  productsWithoutCost: null,
  netGrosze: null,
};

/** The day of a server from before day-report, as far as its two reports tell it. */
export function olderReport(day: DayMoneyData, net: DayNet | null, currency: string): DayReport {
  const unassigned = day.unassignedProductsGrosze ?? 0;
  const all = dayMoney(day.staff, unassigned);
  return {
    date: day.date,
    currency,
    scope: day.scope,
    settles: false,
    clients: null,
    services: all.visits,
    revenueGrosze: net?.revenueGrosze ?? all.services + all.products,
    payments: net?.payments ?? day.payments,
    servicesGrosze: all.services,
    productsGrosze: all.products,
    commissionGrosze: all.servicePay + all.monthTopUp + all.productPay,
    staff: day.staff.map((person) => {
      const own = dayMoney([person]);
      const revenueGrosze = own.services + own.products;
      const payments = staffPayments(day, person);
      return {
        ...unknownPart,
        id: person.id,
        name: person.name,
        clients: null,
        services: own.visits,
        revenueGrosze,
        // That server counts whole bills, with products credited to somebody else.
        payments:
          payments.reduce((sum, p) => sum + p.amountGrosze, 0) === revenueGrosze ? payments : [],
        commissionGrosze: own.servicePay + own.monthTopUp + own.productPay,
        serviceCommissionGrosze: own.servicePay,
        servicePercent: person.commissionPercent ?? null,
        serviceBase: person.commissionBase,
        productCommissionGrosze: own.productPay,
        productPercent: person.productCommissionPercent ?? null,
        productBase: person.productCommissionBase,
        monthTopUpGrosze: own.monthTopUp,
        tipsGrosze: person.tipsGrosze,
        payoutGrosze: own.payout,
        settled: null,
        settledAt: null,
        rows: null,
      };
    }),
    sale: unassigned
      ? { ...unknownPart, revenueGrosze: unassigned, payments: [], quantity: null, rows: null }
      : null,
    net,
  };
}

type Salon = { orgId: string; locationId: string; role: string; currency: string };

function validPayments(payments: DayReport['payments']) {
  return Array.isArray(payments) && payments.every((p) => Number.isSafeInteger(p?.amountGrosze));
}

function validPart(part: Pick<ReportPart, 'revenueGrosze' | 'payments'>) {
  return Number.isSafeInteger(part?.revenueGrosze) && validPayments(part.payments);
}

// Keep incomplete responses on the screen's retry path, without turning missing money into zero.
function checkedReport(report: DayReport, date: string): DayReport {
  if (
    report?.date !== date ||
    !validPart(report) ||
    !Array.isArray(report.staff) ||
    !report.staff.every((person) => typeof person?.name === 'string') ||
    (report.sale != null && !validPart(report.sale)) ||
    (report.net != null &&
      (report.net.date !== date ||
        !validPart(report.net) ||
        !Number.isSafeInteger(report.net.netGrosze)))
  )
    throw new ApiError(502, 'Invalid day report');
  return report.clients === undefined ? { ...report, clients: null } : report;
}

export async function readDayReport(
  api: BusinessApi,
  salon: Salon,
  date: string,
): Promise<DayReport> {
  try {
    const report = await api['authed']<FullReport>(
      'GET',
      `/v1/organizations/${encodeURIComponent(salon.orgId)}/locations/${encodeURIComponent(salon.locationId)}/reports/day-report?date=${encodeURIComponent(date)}`,
    );
    return checkedReport(report, date);
  } catch (e) {
    if (!(e instanceof ApiError && (e.status === 404 || e.status === 501))) throw e;
    // Nobody but the owner may ask for VAT, purchase costs and the net.
    const [day, net] = await Promise.all([
      readDayMoney(api, salon, date),
      salon.role === 'owner' ? readDayNet(api, salon, date) : null,
    ]);
    // A standalone legacy summary supplies its own day. Combined reports must match the requested day.
    const summary = day.date === undefined ? { ...day, date } : day;
    return checkedReport(olderReport(summary, net, salon.currency), net ? date : summary.date);
  }
}
