import type { AppConfig } from '../config/config';
import type { MailMessage } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { ALERT_WORDS, fill } from './staff-alert-texts';

/** AU-C6: the e-mail to an owner when renewing from Base failed twice in a row. */
export const STAFF_SYNC_FAILED = 'staff_sync_failed';

export interface SyncFailedPayload {
  userId: string;
  locationId: string;
  errorCode: string;
  failures: number;
}

/**
 * Built when it is sent, from the account as it is then: no e-mail when the person no longer
 * owns the salon or the salon turned the alert off meanwhile.
 */
export async function syncFailedMail(
  prisma: PrismaService,
  config: AppConfig,
  payload: SyncFailedPayload,
): Promise<MailMessage[] | null> {
  const location = await prisma.location.findUnique({
    where: { id: payload.locationId },
    select: {
      name: true,
      organizationId: true,
      staffAlertSettings: { select: { syncFailure: true } },
    },
  });
  if (!location || location.staffAlertSettings?.syncFailure === false) return null;
  const owner = await prisma.membership.findFirst({
    where: {
      userId: payload.userId,
      organizationId: location.organizationId,
      role: 'owner',
      status: 'active',
    },
    select: { user: { select: { email: true, locale: true } } },
  });
  if (!owner) return null;
  const words = ALERT_WORDS[owner.user.locale];
  const form = new Intl.PluralRules(owner.user.locale).select(payload.failures);
  const link = `${config.APP_WEB_URL}/${owner.user.locale}/app/shop/settings`;
  return [
    {
      to: owner.user.email,
      subject: fill(words.syncMailSubject, { salon: location.name }),
      text: fill(words.syncMailText, {
        failures: payload.failures,
        times: words.syncMailTimes?.[form === 'one' || form === 'few' ? form : 'many'] ?? '',
        code: payload.errorCode,
        link,
      }),
      actions: [{ label: words.syncFailedTitle, url: link }],
      lang: owner.user.locale,
    },
  ];
}
