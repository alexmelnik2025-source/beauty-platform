import { clientSubject, formatPrice, LOCALE_TAGS } from '../booking/booking-templates';
import type { Locale } from '../generated/prisma/client';
import { pushBody, pushLocale } from '../push/push-texts';
import { visitChangeTitle } from '../mail/visit-change';

/** What a push shows on the lock screen: the visit, never contacts or prices. */
export interface PushText {
  title: string;
  body: string;
}

/** "pt 12 gru, 10:00" — short enough for a lock screen. */
export function shortWhen(date: Date, timeZone: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[pushLocale(locale)], {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/**
 * Push types the client app may receive (`data.type`); the app opens the visit `appointmentId`.
 * `waitlist_offer` (owner 08.12.2026) carries `waitlistEntryId` instead: the app opens the
 * waiting list in "Moje wizyty" with the held time to confirm or decline.
 */
export const CLIENT_PUSH_TYPES = [
  'client_confirmation',
  'client_awaiting_approval',
  'client_reminder_days',
  'client_reminder',
  'client_rescheduled',
  'client_changed',
  'client_cancelled',
  'visit_summary',
  'waitlist_offer',
] as const;
export type ClientPushType = (typeof CLIENT_PUSH_TYPES)[number];

const VISIT_TITLE: Record<Locale, string> = {
  pl: 'Twoja wizyta',
  uk: 'Ваш візит',
  ru: 'Ваш визит',
  en: 'Your appointment',
  tr: 'Randevunuz',
  sq: 'Takimi juaj',
};

type AppointmentPushType = Exclude<ClientPushType, 'visit_summary' | 'waitlist_offer'>;

function appointmentTitle(type: AppointmentPushType, locale: Locale): string {
  if (!CLIENT_PUSH_TYPES.includes(type)) return VISIT_TITLE[locale];
  if (type === 'client_changed') return visitChangeTitle(locale);
  if (type === 'client_awaiting_approval' && locale === 'en') {
    return 'Booking awaiting salon confirmation';
  }
  return clientSubject(type === 'client_reminder_days' ? 'client_reminder' : type, locale);
}

export function appointmentPushText(
  type: AppointmentPushType,
  locale: Locale,
  visit: { salonName: string; serviceName: string; startAt: Date; timeZone: string },
): PushText {
  locale = pushLocale(locale);
  return {
    title: appointmentTitle(type, locale),
    body: pushBody(
      [shortWhen(visit.startAt, visit.timeZone, locale), visit.serviceName, visit.salonName].join(
        ' · ',
      ),
    ),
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
  const w = VISIT_SUMMARY_WORDS[pushLocale(locale)];
  const full = `${input.salonName}: ${input.products.join(', ')}. ${w.action}.`;
  return {
    title: w.title,
    body: full.length <= 110 ? full : pushBody(`${w.action}. · ${input.salonName}`),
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

/** Owner 08.12.2026: «Zwolnił się termin {day}, {time} — potwierdź w ciągu 30 min». */
const WAITLIST_OFFER_WORDS: Record<
  Locale,
  { title: string; body: (day: string, time: string, minutes: number) => string }
> = {
  pl: {
    title: 'Termin czeka na Ciebie',
    body: (day, time, m) => `Zwolnił się termin ${day}, ${time} — potwierdź w ciągu ${m} min`,
  },
  en: {
    title: 'A time is waiting for you',
    body: (day, time, m) => `A time has freed up: ${day}, ${time} — confirm within ${m} min`,
  },
  uk: {
    title: 'Час чекає на вас',
    body: (day, time, m) => `Звільнився час ${day}, ${time} — підтвердіть протягом ${m} хв`,
  },
  ru: {
    title: 'Время ждёт вас',
    body: (day, time, m) => `Освободилось время ${day}, ${time} — подтвердите в течение ${m} мин`,
  },
  tr: {
    title: 'Bir saat sizi bekliyor',
    body: (day, time, m) => `Bir saat boşaldı: ${day}, ${time} — ${m} dk içinde onaylayın`,
  },
  sq: {
    title: 'Një orar ju pret',
    body: (day, time, m) => `U lirua një orar ${day}, ${time} — konfirmoni brenda ${m} min`,
  },
};

/** The push of a waiting-list offer: the day and time held, how long to confirm, the salon. */
export function waitlistOfferPushText(
  locale: Locale,
  offer: { salonName: string; serviceName: string; date: string; time: string; minutes: number },
): PushText {
  locale = pushLocale(locale);
  const words = WAITLIST_OFFER_WORDS[locale];
  const [y, m, d] = offer.date.split('-').map(Number) as [number, number, number];
  const day = new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(Date.UTC(y, m - 1, d)));
  return {
    title: words.title,
    body: pushBody(
      `${words.body(day, offer.time, offer.minutes)} · ${offer.serviceName} · ${offer.salonName}`,
    ),
  };
}
