import type { AppConfig } from '../config/config';
import type { MailMessage } from '../mail/mail.service';
import type { ClientPushNotice } from '../client-push/client-push.service';
import { searchAlertPushText } from '../client-push/client-push.texts';
import type { PrismaService } from '../prisma/prisma.service';
import { renderWaitlistFreeEmail } from '../waitlist/waitlist-templates';

/** Outbox type: somebody is free for a search that found nobody (owner 02.01.2027). */
export const SEARCH_ALERT = 'search_alert';

export interface SearchAlertNotification {
  alertId: string;
  staffId: string;
  serviceId: string;
  /** The first free times, "17:15" in the salon's time zone. */
  times: string[];
}

/** The one message of an alert, in the words of the waiting list; null = cancelled meanwhile. */
export async function searchAlertMail(
  prisma: PrismaService,
  config: AppConfig,
  payload: SearchAlertNotification,
): Promise<{ mail: MailMessage; push: ClientPushNotice } | null> {
  const { alertId: id, staffId, serviceId, times } = payload;
  const [alert, staff, service] = await Promise.all([
    prisma.searchAlert.findUnique({ where: { id }, include: { person: true } }),
    prisma.staffMember.findUnique({ where: { id: staffId }, include: { location: true } }),
    prisma.service.findUnique({ where: { id: serviceId }, select: { name: true } }),
  ]);
  if (alert?.status !== 'notified' || !staff || !service) return null;
  // Delivered late: nothing useful is left to say.
  if (alert.expiresAt.getTime() <= Date.now()) return null;
  const { email, locale } = alert.person;
  const details = {
    salonName: staff.location.name,
    serviceName: service.name,
    staffName: staff.displayName,
    date: alert.date.toISOString().slice(0, 10),
    timeZone: staff.location.timezone,
  };
  const query = new URLSearchParams({ service: serviceId, staff: staffId });
  const { subject, text } = renderWaitlistFreeEmail(
    locale,
    details,
    times,
    `${config.APP_WEB_URL}/${locale}/b/${staff.location.slug}?${query}`,
  );
  return {
    mail: { to: email, subject, text, lang: locale },
    push: {
      email,
      type: SEARCH_ALERT,
      searchAlertId: id,
      locale,
      text: (l) => searchAlertPushText(l, { ...details, time: times[0] ?? '' }),
    },
  };
}
