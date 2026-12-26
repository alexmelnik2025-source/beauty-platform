import type { Appointment, Locale } from '../generated/prisma/client';
import type { MailMessage } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { instantToLocal } from '../scheduling/time';

/**
 * AU-C8 (owner 08.12.2026): after «Nie przyszedł» the salon may send the client one e-mail
 * «Umów nowy termin» with the booking link — a transactional message about the missed visit,
 * not marketing (no consent needed, no discount, no reminder series). At most one per visit.
 */
export const CLIENT_NO_SHOW_REBOOK = 'client_no_show_rebook';

export interface NoShowRebookPayload {
  appointmentId: string;
}

interface Words {
  subject: string;
  text: string;
  button: string;
}

/** The words the owner approves (the Polish text is quoted in the pull request). */
export const NO_SHOW_WORDS: Record<Locale, Words> = {
  pl: {
    subject: 'Umów nowy termin — {salon}',
    text: 'Dzień dobry {name},\n\nbyliśmy umówieni {date} o {time} ({service}), ale nie udało nam się spotkać. Rozumiemy — czasem coś wypada.\n\nJeśli chcesz, wybierz nowy, wygodny termin:\n{link}\n\nDo zobaczenia!\n{salon}',
    button: 'Umów nowy termin',
  },
  en: {
    subject: 'Book a new time — {salon}',
    text: 'Hello {name},\n\nwe had an appointment on {date} at {time} ({service}), but we did not get to meet. We understand — sometimes things come up.\n\nIf you like, choose a new time that suits you:\n{link}\n\nSee you soon!\n{salon}',
    button: 'Book a new time',
  },
  uk: {
    subject: 'Оберіть новий час — {salon}',
    text: 'Добрий день, {name}!\n\nМи домовлялися на {date} о {time} ({service}), але зустрітися не вдалося. Розуміємо — іноді щось стається.\n\nЯкщо бажаєте, оберіть новий зручний час:\n{link}\n\nДо зустрічі!\n{salon}',
    button: 'Обрати новий час',
  },
  ru: {
    subject: 'Выберите новое время — {salon}',
    text: 'Здравствуйте, {name}!\n\nМы договаривались на {date} в {time} ({service}), но встретиться не получилось. Понимаем — иногда что-то случается.\n\nЕсли хотите, выберите новое удобное время:\n{link}\n\nДо встречи!\n{salon}',
    button: 'Выбрать новое время',
  },
  tr: {
    subject: 'Yeni bir randevu alın — {salon}',
    text: 'Merhaba {name},\n\n{date} saat {time} için randevumuz vardı ({service}), ancak görüşemedik. Anlıyoruz — bazen bir şeyler çıkabilir.\n\nDilerseniz size uygun yeni bir zaman seçin:\n{link}\n\nGörüşmek üzere!\n{salon}',
    button: 'Yeni randevu al',
  },
  sq: {
    subject: 'Rezervoni një orar të ri — {salon}',
    text: 'Përshëndetje {name},\n\nkishim një takim më {date} në orën {time} ({service}), por nuk arritëm të takohemi. E kuptojmë — ndonjëherë ndodhin gjëra.\n\nNëse dëshironi, zgjidhni një orar të ri që ju përshtatet:\n{link}\n\nShihemi së shpejti!\n{salon}',
    button: 'Rezervo një orar të ri',
  },
};

function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);
}

/** 2026-12-10 → 10.12.2026 (every client language reads this form). */
const dotted = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`;

export function renderNoShowRebook(
  locale: Locale,
  v: { name: string; date: string; time: string; service: string; salon: string; link: string },
): { subject: string; text: string; button: string } {
  const w = NO_SHOW_WORDS[locale];
  const values = { ...v, date: dotted(v.date) };
  return { subject: fill(w.subject, values), text: fill(w.text, values), button: w.button };
}

/** Check again at delivery because the client can book while the offer is queued. */
export async function canOfferRebooking(
  prisma: PrismaService,
  visit: Pick<Appointment, 'status' | 'locationId' | 'serviceId' | 'customerId' | 'startAt'> & {
    customer: { email: string | null; anonymizedAt: Date | null } | null;
  },
): Promise<boolean> {
  if (
    visit.status !== 'no_show' ||
    !visit.customerId ||
    !visit.customer?.email ||
    visit.customer.anonymizedAt
  )
    return false;
  const replacement = await prisma.appointment.findFirst({
    where: {
      locationId: visit.locationId,
      customerId: visit.customerId,
      serviceId: visit.serviceId,
      status: 'confirmed',
      createdAt: { gte: visit.startAt },
      startAt: { gt: new Date() },
    },
    select: { id: true },
  });
  return !replacement;
}

/**
 * Built when it is sent: nothing when the visit is no longer «Nie przyszedł» (corrected
 * meanwhile), the client has no e-mail or asked to remove their data.
 */
export async function noShowRebookMail(
  prisma: PrismaService,
  config: { APP_WEB_URL: string },
  payload: NoShowRebookPayload,
): Promise<MailMessage[] | null> {
  const visit = await prisma.appointment.findUnique({
    where: { id: payload.appointmentId },
    include: {
      customer: true,
      service: { select: { name: true } },
      location: { select: { name: true, slug: true, timezone: true, email: true } },
    },
  });
  if (!visit?.customer?.email || !(await canOfferRebooking(prisma, visit))) return null;
  const customer = visit.customer;
  const locale = customer.locale;
  const local = instantToLocal(visit.startAt.getTime(), visit.location.timezone);
  const query = new URLSearchParams({ service: visit.serviceId, staff: visit.staffId });
  const link = `${config.APP_WEB_URL}/${locale}/b/${visit.location.slug}?${query}`;
  const mail = renderNoShowRebook(locale, {
    name: customer.name,
    date: local.date,
    time: local.time,
    service: visit.service.name,
    salon: visit.location.name,
    link,
  });
  return [
    {
      to: visit.customer.email,
      subject: mail.subject,
      text: mail.text,
      actions: [{ label: mail.button, url: link }],
      lang: locale,
      senderName: visit.location.name,
      ...(visit.location.email ? { replyTo: visit.location.email } : {}),
    },
  ];
}
