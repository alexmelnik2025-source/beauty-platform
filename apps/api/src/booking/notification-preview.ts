import { addressText } from '../common/usa';
import { marketingEmail } from './marketing-templates';
import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import type { Location } from '../generated/prisma/client';
import { renderReviewRequestEmail } from '../reviews/review-request';
import { addDays, instantToLocal, zonedToInstant } from '../scheduling/time';
import { renderWaitlistFreeEmail } from '../waitlist/waitlist-templates';
import { formatPrice, formatWhen, renderAppointmentEmail } from './booking-templates';
import { renderVisitChange } from '../mail/visit-change';
import { renderComebackEmail } from './comeback';
import { renderRebookEmail } from './rebook-reminder';

export const previewInput = z.object({
  kind: z.enum([
    'days',
    'hours',
    'rebook',
    'birthday',
    'winback',
    'comeback',
    'review',
    'waitlist',
    'client_confirmation',
    'client_rescheduled',
    'client_cancelled',
  ]),
  salonText: z.string().trim().max(500).optional(),
});
export const previewResponse = responseSchema(
  'NotificationPreview',
  z.strictObject({
    subject: z.string(),
    text: z.string(),
    times: z
      .array(z.string())
      .optional()
      .describe('"comeback": the free times under the text, each a link in the real message'),
  }),
);

const sampleProduct = {
  pl: 'Pomada',
  en: 'Pomade',
  uk: 'Помада',
  ru: 'Помада',
  tr: 'Pomad',
  sq: 'Pomadë',
  lt: 'Plaukų pomada',
  de: 'Pomade',
  fr: 'Cire coiffante',
  es: 'Cera para el pelo',
  it: 'Cera per capelli',
  pt: 'Cera para o cabelo',
  lv: 'Pomāde',
  et: 'Pumat',
  cs: 'Pomáda',
  sk: 'Pomáda',
  nl: 'Pomade',
  ro: 'Pomadă',
  bg: 'Помада',
  hr: 'Pomada',
  sl: 'Pomada',
  da: 'Pomade',
  sv: 'Pomada',
  fi: 'Pomada',
  el: 'Πομάδα',
  hu: 'Pomádé',
};

/** Render with the delivery templates, but never mint a token or enqueue an email. */
export function notificationPreview(
  location: Pick<
    Location,
    | 'name'
    | 'defaultLocale'
    | 'addressLine'
    | 'postalCode'
    | 'city'
    | 'state'
    | 'timezone'
    | 'currency'
  > &
    Partial<
      Pick<
        Location,
        | 'birthdayDiscountPercent'
        | 'birthdayValidityDays'
        | 'birthdaySendDaysBefore'
        | 'winbackText'
        | 'rebookReminderText'
        | 'rebookReminderDays'
      >
    >,
  input: z.infer<typeof previewInput>,
) {
  const locale = location.defaultLocale;
  const start = new Date(Date.now() + 7 * 86400_000);
  const link = 'https://example.com';
  const details = {
    salonName: location.name,
    staffName: 'Alex',
    serviceName: {
      pl: 'Strzyżenie',
      en: 'Haircut',
      uk: 'Стрижка',
      ru: 'Стрижка',
      tr: 'Saç kesimi',
      sq: 'Prerje flokësh',
      lt: 'Kirpimas',
      de: 'Haarschnitt',
      fr: 'Coupe',
      es: 'Corte de pelo',
      it: 'Taglio',
      pt: 'Corte de cabelo',
      lv: 'Matu griezums',
      et: 'Lõikus',
      cs: 'Střih',
      sk: 'Strihanie',
      nl: 'Knippen',
      ro: 'Tuns',
      bg: 'Подстригване',
      hr: 'Šišanje',
      sl: 'Striženje',
      da: 'Klipning',
      sv: 'Klippning',
      fi: 'Hiustenleikkuu',
      el: 'Κούρεμα',
      hu: 'Hajvágás',
    }[locale],
    address: addressText(location),
    when: formatWhen(start, location.timezone, locale),
    timeZone: location.timezone,
    price: formatPrice(8000, location.currency, locale),
    customerName: '',
    customerPhone: '',
  };
  if (input.kind === 'birthday' || input.kind === 'winback') {
    const offer =
      input.kind === 'birthday'
        ? {
            percent: location.birthdayDiscountPercent ?? 10,
            code: 'DEMO-2026',
            // The validity counts from the birthday, also when the gift goes a week earlier.
            validThrough: addDays(
              instantToLocal(Date.now(), location.timezone).date,
              (location.birthdaySendDaysBefore ?? 0) + (location.birthdayValidityDays ?? 30) - 1,
            ),
            timeZone: location.timezone,
            early: (location.birthdaySendDaysBefore ?? 0) > 0,
          }
        : (input.salonText ?? location.winbackText) || null;
    return marketingEmail(locale, location.name, link, link, offer);
  }
  if (input.kind === 'comeback') {
    const today = instantToLocal(Date.now(), location.timezone).date;
    const times = [1, 2, 4].map((days, i) => ({
      start: new Date(
        zonedToInstant(
          addDays(today, days),
          [17 * 60 + 15, 18 * 60, 16 * 60 + 30][i]!,
          location.timezone,
        ),
      ).toISOString(),
      link,
    }));
    const { body, actions } = renderComebackEmail(locale, {
      ...details,
      days: 28,
      times,
      bookLink: link,
      unsubscribeLink: link,
    });
    return { subject: location.name, text: body, times: actions.map((a) => a.label) };
  }
  if (input.kind === 'rebook')
    return renderRebookEmail(locale, {
      ...details,
      salonText: (input.salonText ?? location.rebookReminderText) || null,
      timeZone: location.timezone,
      lastVisit: new Date(Date.now() - (location.rebookReminderDays || 28) * 86400_000),
      bookLink: link,
      unsubscribeLink: link,
    });
  if (input.kind === 'review') return renderReviewRequestEmail(locale, { ...details, link });
  if (input.kind === 'client_rescheduled') {
    const example = (startMs: number) => ({
      start: new Date(startMs).toISOString(),
      end: new Date(startMs + 30 * 60_000).toISOString(),
      staff: details.staffName,
      service: details.serviceName,
      staffId: 'staff',
      serviceId: 'service',
    });
    const { subject, text } = renderVisitChange(
      locale,
      example(start.getTime() - 3600_000),
      example(start.getTime()),
      location.timezone,
      link,
      { ...details, calendarLink: link + '/calendar.ics' },
    );
    return { subject, text };
  }
  if (input.kind === 'waitlist') {
    const { date, time } = instantToLocal(start.getTime(), location.timezone);
    return renderWaitlistFreeEmail(
      locale,
      { ...details, date, timeZone: location.timezone },
      [time],
      link,
    );
  }
  const kind = input.kind === 'days' || input.kind === 'hours' ? 'client_reminder' : input.kind;
  const { subject, text } = renderAppointmentEmail(kind, locale, {
    ...details,
    manageLink: input.kind === 'client_cancelled' ? undefined : link,
    reminderStart: input.kind === 'days' ? start.toISOString() : undefined,
    calendarLink: input.kind === 'client_cancelled' ? undefined : link + '/calendar.ics',
    products: kind === 'client_reminder' ? [`${sampleProduct[locale]} × 2`] : undefined,
  });
  return { subject, text };
}
