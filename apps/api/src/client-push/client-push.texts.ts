import {
  clientSubject,
  formatPrice,
  LOCALE_TAGS,
  type NotificationKind,
} from '../booking/booking-templates';
import type { Locale } from '../generated/prisma/client';
import { visitChangeTitle } from '../mail/visit-change';

/** What a push shows on the lock screen: the visit, never contacts or prices. */
export interface PushText {
  title: string;
  body: string;
}

/** "pt 12 gru, 10:00" — short enough for a lock screen. */
export function shortWhen(date: Date, timeZone: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/** Push types the client app may receive (`data.type`); the app opens the visit `appointmentId`. */
export const CLIENT_PUSH_TYPES = [
  'client_confirmation',
  'client_awaiting_approval',
  'client_reminder_days',
  'client_reminder',
  'client_rescheduled',
  'client_changed',
  'client_cancelled',
  'visit_summary',
] as const;
export type ClientPushType = (typeof CLIENT_PUSH_TYPES)[number];

/** The push sent with a client email about a visit, in the email's words (its subject is the title). */
export function appointmentPushText(
  type: Exclude<ClientPushType, 'visit_summary'>,
  locale: Locale,
  visit: { salonName: string; serviceName: string; startAt: Date; timeZone: string },
): PushText {
  const title =
    type === 'client_changed'
      ? visitChangeTitle(locale)
      : clientSubject(
          (type === 'client_reminder_days' ? 'client_reminder' : type) as NotificationKind,
          locale,
        );
  return {
    title,
    body: [
      shortWhen(visit.startAt, visit.timeZone, locale),
      visit.serviceName,
      visit.salonName,
    ].join(' · '),
  };
}

interface SummaryWords {
  title: string;
  intro: (salon: string, service: string, staff: string) => string;
  pickup: string;
  action: string;
}

/**
 * "Czym Cię stylizowaliśmy": service information about the client's own visit — which products
 * were used — and how to reserve them for pickup (paid at the salon). No discounts, no promotion.
 */
export const VISIT_SUMMARY_WORDS: Record<Locale, SummaryWords> = {
  pl: {
    title: 'Czym Cię stylizowaliśmy',
    intro: (salon, service, staff) =>
      `Produkty użyte podczas Twojej wizyty w ${salon} (${service}, ${staff}):`,
    pickup: 'Możesz je odłożyć i odebrać w salonie — płatność na miejscu.',
    action: 'Odbierz w salonie',
  },
  en: {
    title: 'What we styled you with',
    intro: (salon, service, staff) =>
      `Products used at your visit to ${salon} (${service}, ${staff}):`,
    pickup: 'You can reserve them and pick them up at the salon — you pay there.',
    action: 'Pick up at the salon',
  },
  uk: {
    title: 'Чим ми вас стилізували',
    intro: (salon, service, staff) =>
      `Продукти, використані під час вашого візиту в ${salon} (${service}, ${staff}):`,
    pickup: 'Їх можна відкласти й забрати в салоні — оплата на місці.',
    action: 'Забрати в салоні',
  },
  ru: {
    title: 'Чем мы вас стилизовали',
    intro: (salon, service, staff) =>
      `Продукты, использованные во время вашего визита в ${salon} (${service}, ${staff}):`,
    pickup: 'Их можно отложить и забрать в салоне — оплата на месте.',
    action: 'Забрать в салоне',
  },
  tr: {
    title: 'Sizi neyle şekillendirdik',
    intro: (salon, service, staff) =>
      `${salon} ziyaretinizde kullanılan ürünler (${service}, ${staff}):`,
    pickup: 'Bunları ayırtıp salonda teslim alabilirsiniz — ödeme salonda.',
    action: 'Salonda teslim al',
  },
  sq: {
    title: 'Me çfarë ju stiluam',
    intro: (salon, service, staff) =>
      `Produktet e përdorura gjatë vizitës suaj në ${salon} (${service}, ${staff}):`,
    pickup: 'Mund t’i rezervoni dhe t’i merrni në sallon — paguani atje.',
    action: 'Merre në sallon',
  },
};

/** The push of the visit summary: the salon and the products' names. */
export function visitSummaryPushText(
  locale: Locale,
  input: { salonName: string; products: string[] },
): PushText {
  const w = VISIT_SUMMARY_WORDS[locale] ?? VISIT_SUMMARY_WORDS.pl;
  return {
    title: w.title,
    body: `${input.salonName}: ${input.products.join(', ')}. ${w.action}.`,
  };
}

/** A product line of the visit summary email: "Pomada — 25,00 zł". */
export function productLine(
  locale: Locale,
  product: { name: string; priceGrosze: number },
  currency: string,
): string {
  return `${product.name} — ${formatPrice(product.priceGrosze, currency, locale)}`;
}
