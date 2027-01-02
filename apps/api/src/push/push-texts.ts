import { LOCALE_TAGS } from '../booking/booking-templates';
import { clockText, salonWords, shortDate } from '../common/usa';
import type { Locale } from '../generated/prisma/client';
import { alertPushMessage, isAlertType } from '../staff-alerts/alert-push';
import type { NotificationData, OutboxStats } from '../common/system.responses';
import { firstName, personField, pushBody, serviceField } from './push-fit';
import type { PushMessage } from './push.sender';

const TITLES: Record<Locale, Record<string, string>> = {
  pl: {
    'appointment.booked': 'Nowa rezerwacja online',
    'appointment.created': 'Nowa wizyta',
    'appointment.rescheduled': 'Wizyta przeniesiona',
    'appointment.cancelled': 'Wizyta odwołana',
    'appointment.product_added': 'Klient dodał produkt do wizyty',
  },
  uk: {
    'appointment.booked': 'Новий онлайн-запис',
    'appointment.created': 'Новий запис',
    'appointment.rescheduled': 'Запис перенесено',
    'appointment.cancelled': 'Запис скасовано',
    'appointment.product_added': 'Клієнт додав товар до запису',
  },
  ru: {
    'appointment.booked': 'Новая онлайн-запись',
    'appointment.created': 'Новая запись',
    'appointment.rescheduled': 'Запись перенесена',
    'appointment.cancelled': 'Запись отменена',
    'appointment.product_added': 'Клиент добавил товар к записи',
  },
  en: {
    'appointment.booked': 'New online booking',
    'appointment.created': 'New appointment',
    'appointment.rescheduled': 'Appointment moved',
    'appointment.cancelled': 'Appointment cancelled',
    'appointment.product_added': 'Client added a product to the visit',
  },
  tr: {
    'appointment.booked': 'Yeni online rezervasyon',
    'appointment.created': 'Yeni randevu',
    'appointment.rescheduled': 'Randevu taşındı',
    'appointment.cancelled': 'Randevu iptal edildi',
    'appointment.product_added': 'Müşteri randevuya ürün ekledi',
  },
  sq: {
    'appointment.booked': 'Rezervim i ri online',
    'appointment.created': 'Takim i ri',
    'appointment.rescheduled': 'Takimi u zhvendos',
    'appointment.cancelled': 'Takimi u anulua',
    'appointment.product_added': 'Klienti shtoi një produkt në takim',
  },
  lt: {
    'appointment.booked': 'Nauja internetinė rezervacija',
    'appointment.created': 'Naujas vizitas',
    'appointment.rescheduled': 'Vizitas perkeltas',
    'appointment.cancelled': 'Vizitas atšauktas',
    'appointment.product_added': 'Klientas pridėjo prekę prie vizito',
  },
  de: {
    'appointment.booked': 'Neue Onlinebuchung',
    'appointment.created': 'Neuer Termin',
    'appointment.rescheduled': 'Termin verschoben',
    'appointment.cancelled': 'Termin storniert',
    'appointment.product_added': 'Kunde hat ein Produkt hinzugefügt',
  },
  fr: {
    'appointment.booked': 'Nouvelle réservation en ligne',
    'appointment.created': 'Nouveau rendez-vous',
    'appointment.rescheduled': 'Rendez-vous déplacé',
    'appointment.cancelled': 'Rendez-vous annulé',
    'appointment.product_added': 'Un client a ajouté un produit',
  },
  es: {
    'appointment.booked': 'Nueva reserva en línea',
    'appointment.created': 'Nueva cita',
    'appointment.rescheduled': 'Cita cambiada de hora',
    'appointment.cancelled': 'Cita cancelada',
    'appointment.product_added': 'Un cliente ha añadido un producto a su cita',
  },
  it: {
    'appointment.booked': 'Nuova prenotazione online',
    'appointment.created': 'Nuovo appuntamento',
    'appointment.rescheduled': 'Appuntamento spostato',
    'appointment.cancelled': 'Appuntamento annullato',
    'appointment.product_added': 'Un cliente ha aggiunto un prodotto',
  },
  pt: {
    'appointment.booked': 'Nova marcação online',
    'appointment.created': 'Nova marcação',
    'appointment.rescheduled': 'Marcação alterada',
    'appointment.cancelled': 'Marcação cancelada',
    'appointment.product_added': 'Um cliente adicionou um produto à marcação',
  },
  lv: {
    'appointment.booked': 'Jauna tiešsaistes rezervācija',
    'appointment.created': 'Jauna vizīte',
    'appointment.rescheduled': 'Vizīte pārcelta',
    'appointment.cancelled': 'Vizīte atcelta',
    'appointment.product_added': 'Klients pievienoja vizītei preci',
  },
  et: {
    'appointment.booked': 'Uus veebibroneering',
    'appointment.created': 'Uus visiit',
    'appointment.rescheduled': 'Visiidi aeg muudetud',
    'appointment.cancelled': 'Visiit tühistatud',
    'appointment.product_added': 'Klient lisas visiidile toote',
  },
  cs: {
    'appointment.booked': 'Nová online rezervace',
    'appointment.created': 'Nová návštěva',
    'appointment.rescheduled': 'Návštěva přesunuta',
    'appointment.cancelled': 'Návštěva zrušena',
    'appointment.product_added': 'Klient přidal produkt k návštěvě',
  },
  sk: {
    'appointment.booked': 'Nová online rezervácia',
    'appointment.created': 'Nová návšteva',
    'appointment.rescheduled': 'Návšteva presunutá',
    'appointment.cancelled': 'Návšteva zrušená',
    'appointment.product_added': 'Klient pridal produkt k návšteve',
  },
  nl: {
    'appointment.booked': 'Nieuwe onlineboeking',
    'appointment.created': 'Nieuwe afspraak',
    'appointment.rescheduled': 'Afspraak verzet',
    'appointment.cancelled': 'Afspraak geannuleerd',
    'appointment.product_added': 'Klant heeft een product toegevoegd',
  },
  ro: {
    'appointment.booked': 'Programare online nouă',
    'appointment.created': 'Programare nouă',
    'appointment.rescheduled': 'Programare mutată',
    'appointment.cancelled': 'Programare anulată',
    'appointment.product_added': 'Clientul a adăugat un produs la programare',
  },
  bg: {
    'appointment.booked': 'Нова онлайн резервация',
    'appointment.created': 'Ново посещение',
    'appointment.rescheduled': 'Преместено посещение',
    'appointment.cancelled': 'Отменено посещение',
    'appointment.product_added': 'Клиентът добави продукт към посещението',
  },
  hr: {
    'appointment.booked': 'Nova online rezervacija',
    'appointment.created': 'Novi termin',
    'appointment.rescheduled': 'Termin je premješten',
    'appointment.cancelled': 'Termin je otkazan',
    'appointment.product_added': 'Klijent je dodao proizvod terminu',
  },
  sl: {
    'appointment.booked': 'Nova spletna rezervacija',
    'appointment.created': 'Nov termin',
    'appointment.rescheduled': 'Termin prestavljen',
    'appointment.cancelled': 'Termin odpovedan',
    'appointment.product_added': 'Stranka je terminu dodala izdelek',
  },
  da: {
    'appointment.booked': 'Ny onlinebooking',
    'appointment.created': 'Ny tid',
    'appointment.rescheduled': 'Tid flyttet',
    'appointment.cancelled': 'Tid afbestilt',
    'appointment.product_added': 'Kunden har føjet en vare til sin tid',
  },
  sv: {
    'appointment.booked': 'Ny onlinebokning',
    'appointment.created': 'Ny bokning',
    'appointment.rescheduled': 'Bokning flyttad',
    'appointment.cancelled': 'Tid avbokad',
    'appointment.product_added': 'Kunden har lagt till en produkt i bokningen',
  },
  fi: {
    'appointment.booked': 'Uusi nettivaraus',
    'appointment.created': 'Uusi varaus',
    'appointment.rescheduled': 'Varaus siirretty',
    'appointment.cancelled': 'Varaus peruttu',
    'appointment.product_added': 'Asiakas lisäsi tuotteen käynnille',
  },
  el: {
    'appointment.booked': 'Νέα online κράτηση',
    'appointment.created': 'Νέο ραντεβού',
    'appointment.rescheduled': 'Το ραντεβού μεταφέρθηκε',
    'appointment.cancelled': 'Το ραντεβού ακυρώθηκε',
    'appointment.product_added': 'Ο πελάτης πρόσθεσε προϊόν στο ραντεβού',
  },
  hu: {
    'appointment.booked': 'Új online foglalás',
    'appointment.created': 'Új időpont',
    'appointment.rescheduled': 'Időpont áthelyezve',
    'appointment.cancelled': 'Időpont lemondva',
    'appointment.product_added': 'A vendég terméket adott az időponthoz',
  },
};

/** "Dodaj produkt do wizyty": before the products the client chose, for the salon to put aside. */
const PUT_ASIDE: Record<Locale, string> = {
  pl: 'Odłóż',
  uk: 'Відкласти',
  ru: 'Отложить',
  en: 'Put aside',
  tr: 'Ayır',
  sq: 'Lëri mënjanë',
  lt: 'Atidėti',
  de: 'Zurücklegen',
  fr: 'À mettre de côté\u00a0',
  es: 'Reservar',
  it: 'Da mettere da parte',
  pt: 'Reservar',
  lv: 'Atlikt',
  et: 'Pange kõrvale',
  cs: 'Odložit',
  sk: 'Odložiť',
  nl: 'Apart leggen',
  ro: 'De pus deoparte',
  bg: 'Отделете',
  hr: 'Odvoji',
  sl: 'Odloži',
  da: 'Læg til side',
  sv: 'Lägg undan',
  fi: 'Varaa sivuun',
  el: 'Κρατήστε',
  hu: 'Félretenni',
};

const UPDATES: Record<Locale, string> = {
  pl: 'Nowe powiadomienie',
  uk: 'Нове сповіщення',
  ru: 'Новое уведомление',
  en: 'New notification',
  tr: 'Yeni bildirim',
  sq: 'Njoftim i ri',
  lt: 'Naujas pranešimas',
  de: 'Neue Mitteilung',
  fr: 'Nouvelle notification',
  es: 'Nueva notificación',
  it: 'Nuova notifica',
  pt: 'Nova notificação',
  lv: 'Jauns paziņojums',
  et: 'Uus teavitus',
  cs: 'Nové oznámení',
  sk: 'Nové oznámenie',
  nl: 'Nieuwe melding',
  ro: 'Notificare nouă',
  bg: 'Ново известие',
  hr: 'Nova obavijest',
  sl: 'Novo obvestilo',
  da: 'Ny notifikation',
  sv: 'Ny avisering',
  fi: 'Uusi ilmoitus',
  el: 'Νέα ειδοποίηση',
  hu: 'Új értesítés',
};

// The admin dashboard is available in four languages. No mail content on the lock screen.
const OUTBOX = {
  pl: { title: 'Problem z wysyłką e-maili', oldest: 'Najdłużej czeka', failed: 'Niewysłane' },
  uk: {
    title: 'Проблема з надсиланням листів',
    oldest: 'Найдовше очікування',
    failed: 'Не надіслано',
  },
  ru: {
    title: 'Проблема с отправкой писем',
    oldest: 'Самое долгое ожидание',
    failed: 'Не отправлено',
  },
  en: { title: 'Email delivery problem', oldest: 'Longest wait', failed: 'Failed' },
};

export function outboxPushMessage(locale: Locale, stats: OutboxStats): PushMessage {
  const lang = locale === 'pl' || locale === 'uk' || locale === 'ru' ? locale : 'en';
  const text = OUTBOX[lang];
  const parts: string[] = [];
  if (stats.problems.includes('stuck')) {
    const unit = lang === 'uk' ? 'хв' : lang === 'ru' ? 'мин' : 'min';
    parts.push(`${text.oldest}: ${Math.round(stats.oldestDueSeconds / 60)} ${unit}`);
  }
  if (stats.failed) parts.push(`${text.failed}: ${stats.failed}`);
  return {
    title: text.title,
    body: parts.join(' · '),
    url: `/${lang}/app/admin/outbox`,
    tag: 'outbox-alert',
  };
}

export function pushLocale(locale: Locale): Locale {
  return Object.hasOwn(TITLES, locale) ? locale : 'pl';
}

/**
 * The push text for a feed notification, in the user's language. It shows on a lock screen, so
 * of the client it carries the first name only (the feed has the full name): no surname, phone
 * or email.
 */
export function pushMessage(
  locale: Locale,
  notification: { type: string; appointmentId: string | null; data: unknown },
  /** The salon's: dates and times read the American way in a US salon. */
  timeZone = 'Europe/Warsaw',
): PushMessage {
  locale = pushLocale(locale);
  const data = (notification.data ?? {}) as Partial<NotificationData>;
  if (isAlertType(notification.type)) {
    const message = alertPushMessage(
      locale,
      { ...notification, type: notification.type },
      timeZone,
    );
    message.body ||= message.title;
    return message;
  }
  const titles = salonWords(TITLES, locale, timeZone, {
    en: { 'appointment.cancelled': 'Appointment canceled' },
    es: { 'appointment.product_added': 'Un cliente ha agregado un producto a su cita' },
  });
  const title = Object.hasOwn(titles, notification.type)
    ? titles[notification.type]!
    : UPDATES[locale];
  // 2026-10-31 → 31.10
  const tag = LOCALE_TAGS[locale];
  const day = data.date ? shortDate(data.date, tag, timeZone) : '';
  const when = [day, data.time && clockText(data.time, tag, timeZone)].filter(Boolean).join(' ');
  const body = pushBody([
    when,
    firstName(data.customerName),
    serviceField(data.serviceName),
    personField(data.staffName),
    {
      label: salonWords(PUT_ASIDE, locale, timeZone, { en: 'Set aside' }),
      items: data.products ?? [],
    },
  ]);
  const query = data.date ? `?date=${data.date}` : '';
  return {
    title,
    body: body || title,
    url: `/${locale}/app/calendar${query}`,
    tag: notification.appointmentId ?? undefined,
  };
}
