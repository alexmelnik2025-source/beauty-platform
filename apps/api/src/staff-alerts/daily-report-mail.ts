import { formatMoney } from '../common/currency';
import type { MailMessage } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { dailyMembers } from './alert-membership';
import type { DailyReport } from './daily-report.schemas';
import { DAILY_WORDS, MONTHLY_WORDS, ALERT_WORDS, fill } from './staff-alert-texts';

export const STAFF_DAILY_REPORT = 'staff_daily_report';
export interface DailyMailPayload {
  locationId: string;
  membershipId: string;
  version: number;
  report: DailyReport;
}

/** Never send an old snapshot to a new membership or after changing the selected sections. */
export async function dailyMail(
  db: PrismaService,
  payload: DailyMailPayload,
): Promise<MailMessage[] | null> {
  const { locationId, membershipId, version, report } = payload;
  const location = await db.location.findUnique({
    where: { id: locationId },
    select: { name: true, organizationId: true },
  });
  if (!location) return null;
  const [recipient] = await dailyMembers(db, location.organizationId, locationId, {
    id: membershipId,
    subscribed: true,
  });
  if (!recipient?.settings.email || recipient.settings.version !== version) return null;
  const { email, locale } = recipient.member.user;
  const w = MONTHLY_WORDS[locale];
  const d = DAILY_WORDS[locale];
  const money = (amount: number) => formatMoney(amount, report.currency, locale);
  const { visits, products, unclosed, till, tomorrow } = report;
  const lines = [location.name, report.date, ''];
  if (report.money) {
    lines.push(
      `${w.revenue}: ${money(report.money.revenueGrosze)}`,
      `${d.occupancy}: ${report.money.occupancyPercent}%`,
    );
  }
  if (visits)
    lines.push(
      `${w.visits}: ${visits.completed}/${visits.total}`,
      `${w.noShows}: ${visits.noShow}`,
      `${d.cancelled}: ${visits.cancelled}`,
    );
  if (products) lines.push(`${w.products}: ${products.quantity} · ${money(products.totalGrosze)}`);
  if (unclosed) lines.push(fill(ALERT_WORDS[locale].unclosedTitle, { count: unclosed.total }));
  if (till) lines.push(till.closed ? d.closed : d.open);
  if (tomorrow)
    lines.push(
      `${tomorrow.date} · ${w.visits}: ${tomorrow.visits} · ${d.occupancy}: ${tomorrow.occupancyPercent}%`,
    );
  return [
    { to: email, subject: `${d.ready} · ${report.date}`, text: lines.join('\n'), lang: locale },
  ];
}
