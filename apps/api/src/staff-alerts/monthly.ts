import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppException, forbidden, notFound } from '../common/app-exception';
import { formatMoney } from '../common/currency';
import type { MembershipContext } from '../common/request-context';
import type { NotificationData } from '../common/system.responses';
import type { Prisma } from '../generated/prisma/client';
import type { MailMessage } from '../mail/mail.service';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import type { SalonReport } from '../reports/reports.responses';
import { ReportsService } from '../reports/reports.service';
import { addDays, instantToLocal } from '../scheduling/time';
import { monthLabel, reportsUrl } from './alert-push';
import { fill, MONTHLY_WORDS } from './staff-alert-texts';

/** AU-C4 / AU-C10: on the 1st at 09:00 of the salon clock; a late server catches up until 12:00. */
export const MONTHLY_MINUTE = 9 * 60;
const MONTHLY_LATEST = 3 * 60;

export const STAFF_MONTHLY_SUMMARY = 'staff_monthly_summary';
export const STAFF_MONTHLY_STATEMENT = 'staff_monthly_statement';

export type MonthlySummary = NonNullable<NotificationData['monthly']>;
export type Statement = NonNullable<NotificationData['statement']>;

export interface MonthlyMailPayload {
  userId: string;
  locationId: string;
  data: NotificationData;
}

/** Same location scope as LocationAccessService.readable, including for queued mail. */
export function alertMembership(
  organizationId: string,
  locationId: string,
): Prisma.MembershipWhereInput {
  return {
    organizationId,
    status: 'active',
    OR: [{ role: 'owner' }, { locations: { some: { locationId } } }],
  };
}

/** "2026-11" → its first and last day. */
export function monthRange(month: string): { from: string; to: string } {
  const from = `${month}-01`;
  const next =
    month.slice(5, 7) === '12'
      ? `${Number(month.slice(0, 4)) + 1}-01-01`
      : `${month.slice(0, 4)}-${String(Number(month.slice(5, 7)) + 1).padStart(2, '0')}-01`;
  return { from, to: addDays(next, -1) };
}

/** The month before the salon's local day, when its clock is on the 1st at 09:00–12:00. */
export function dueMonth(timeZone: string, now: Date): string | null {
  const local = instantToLocal(now.getTime(), timeZone);
  if (local.date.slice(8, 10) !== '01') return null;
  if (local.minute < MONTHLY_MINUTE || local.minute >= MONTHLY_MINUTE + MONTHLY_LATEST) {
    return null;
  }
  return addDays(local.date, -1).slice(0, 7);
}

/** The report of the whole salon, read as its owner would (the numbers of «Raporty»). */
function ownerView(organizationId: string): MembershipContext {
  return {
    membershipId: '',
    organizationId,
    role: 'owner',
    locationIds: [],
    access: 'owner',
    permissions: {} as MembershipContext['permissions'],
  };
}

/** Owners, managers and whoever sees «Raporty» may open any specialist's numbers. */
export const seesEveryone = (m: MembershipContext) =>
  m.role !== 'staff' || m.permissions.viewReports === true;

export function summaryOf(report: SalonReport, month: string): MonthlySummary {
  return {
    month,
    currency: report.location.currency,
    revenueGrosze: report.totals.revenueGrosze,
    ownerEarningsGrosze: report.ownerEarningsGrosze ?? 0,
    visits: report.totals.completed,
    noShows: report.totals.noShow,
    payouts: report.payouts.map((p) => ({ staffName: p.name, payoutGrosze: p.payoutGrosze })),
    topServices: report.servicesRanking.best
      .slice(0, 3)
      .map((s) => ({ name: s.name, completed: s.completed })),
  };
}

export function statementOf(
  report: SalonReport,
  month: string,
  staffId: string,
  staffName: string,
): Statement {
  // The products sold at their visits × their "% od sprzedaży produktów" (owner 08.12.2026) —
  // the very row of «Wypłaty dla zespołu», so the statement matches the payouts.
  const row = report.payouts.find((p) => p.staffId === staffId);
  return {
    month,
    currency: report.location.currency,
    staffName,
    visits: row?.servicesCount ?? 0,
    revenueGrosze: row?.revenueGrosze ?? 0,
    commissionPercent: row?.commissionPercent ?? null,
    commissionBase: row?.commissionBase,
    commissionGrosze: row?.commissionGrosze ?? 0,
    productsGrosze: row?.productsGrosze ?? 0,
    productCommissionPercent: row?.productCommissionPercent ?? 0,
    productCommissionBase: row?.productCommissionBase,
    productCommissionGrosze: row?.productCommissionGrosze ?? 0,
    tipsGrosze: row?.tipsGrosze ?? 0,
    payoutGrosze: row?.payoutGrosze ?? 0,
  };
}

/**
 * AU-C4 «Podsumowanie miesiąca» for owners and AU-C10 «Twoje rozliczenie» for each specialist:
 * the numbers of «Raporty» for the month before. A specialist's statement has only their own
 * row of «Wypłaty dla zespołu» — never anyone else's.
 */
@Injectable()
export class MonthlyReports {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly access: LocationAccessService,
  ) {}

  salonReport(organizationId: string, locationId: string, month: string): Promise<SalonReport> {
    return this.periodReport(organizationId, locationId, monthRange(month));
  }

  /** The same numbers for a part of a month; the caller shows a specialist only their own row. */
  periodReport(
    organizationId: string,
    locationId: string,
    period: { from: string; to: string },
  ): Promise<SalonReport> {
    return this.reports.get(ownerView(organizationId), '', locationId, {
      ...period,
      granularity: 'day',
    });
  }

  /**
   * Whose numbers to show: one's own, or with `staffId` another specialist's of the location for
   * whoever sees all of them.
   */
  async staffFor(m: MembershipContext, userId: string, locationId: string, staffId?: string) {
    if (staffId && !z.uuid().safeParse(staffId).success) throw notFound('Staff member');
    const staff = staffId
      ? await this.prisma.staffMember.findFirst({ where: { id: staffId, locationId } })
      : await this.prisma.staffMember.findFirst({ where: { userId, locationId } });
    if (!staff) throw notFound('Staff member');
    if (!seesEveryone(m) && staff.userId !== userId) throw forbidden();
    return staff;
  }

  /**
   * «Moje rozliczenie»: a specialist sees their own statement only; owners and managers (and
   * whoever sees «Raporty») may pick a specialist of the location.
   */
  async myStatement(
    m: MembershipContext,
    userId: string,
    locationId: string,
    month: string,
    staffId?: string,
  ): Promise<Statement> {
    await this.access.readable(m, locationId);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'month: YYYY-MM');
    }
    const staff = await this.staffFor(m, userId, locationId, staffId);
    const report = await this.salonReport(m.organizationId, locationId, month);
    return statementOf(report, month, staff.id, staff.displayName);
  }
}

// ── E-mails ─────────

/**
 * The e-mail of a monthly feed row, from what the row says (the numbers of the 1st). Nothing
 * when the person no longer works in the salon or the salon turned it off meanwhile.
 */
export async function monthlyMail(
  prisma: PrismaService,
  config: { APP_WEB_URL: string },
  type: string,
  payload: MonthlyMailPayload,
): Promise<MailMessage[] | null> {
  const location = await prisma.location.findUnique({
    where: { id: payload.locationId },
    select: { name: true, organizationId: true, staffAlertSettings: true },
  });
  if (!location) return null;
  const summary = type === STAFF_MONTHLY_SUMMARY;
  const settings = location.staffAlertSettings;
  if (summary ? settings?.monthlySummary === false : settings?.masterStatement === false) {
    return null;
  }
  const member = await prisma.membership.findFirst({
    where: {
      userId: payload.userId,
      ...alertMembership(location.organizationId, payload.locationId),
      ...(summary ? { role: 'owner' as const } : {}),
    },
    select: { user: { select: { email: true, locale: true, name: true } } },
  });
  if (!member) return null;
  const { email, locale, name } = member.user;
  const w = MONTHLY_WORDS[locale];
  const money = (grosze: number, currency: string) => formatMoney(grosze, currency, locale);
  const web = config.APP_WEB_URL;
  if (summary) {
    const s = payload.data.monthly!;
    const values = { month: monthLabel(s.month), salon: location.name };
    const link = `${web}${reportsUrl(locale, s.month)}`;
    const lines = [
      fill(w.summaryLead, values),
      '',
      `${w.revenue}: ${money(s.revenueGrosze, s.currency)}`,
      `${w.ownerEarnings}: ${money(s.ownerEarningsGrosze, s.currency)}`,
      `${w.visits}: ${s.visits}`,
      `${w.noShows}: ${s.noShows}`,
      ...(s.payouts.length
        ? [
            '',
            `${w.payouts}:`,
            ...s.payouts.map((p) => `- ${p.staffName}: ${money(p.payoutGrosze, s.currency)}`),
          ]
        : []),
      ...(s.topServices.length
        ? ['', `${w.topServices}:`, ...s.topServices.map((t) => `- ${t.name}: ${t.completed}`)]
        : []),
      '',
      `${w.open}: ${link}`,
      '',
      w.footer,
    ];
    return [
      {
        to: email,
        subject: fill(w.summarySubject, values),
        text: lines.join('\n'),
        actions: [{ label: w.open, url: link }],
        lang: locale,
      },
    ];
  }
  const s = payload.data.statement!;
  const values = { month: monthLabel(s.month), salon: location.name, name };
  const link = `${web}/${locale}/app/statement?month=${s.month}`;
  const percent = (p: number | null) => (p === null ? '' : ` (${p}%)`);
  const lines = [
    fill(w.statementLead, values),
    '',
    `${w.visits}: ${s.visits}`,
    `${w.services}: ${money(s.commissionGrosze, s.currency)}${percent(s.commissionPercent)}`,
    `${w.products}: ${money(s.productCommissionGrosze, s.currency)}${percent(s.productCommissionPercent)}`,
    `${w.tips}: ${money(s.tipsGrosze, s.currency)}`,
    `${w.payout}: ${money(s.payoutGrosze, s.currency)}`,
    '',
    link,
    '',
    w.footer,
  ];
  return [
    {
      to: email,
      subject: fill(w.statementSubject, values),
      text: lines.join('\n'),
      actions: [{ label: w.payout, url: link }],
      lang: locale,
    },
  ];
}
