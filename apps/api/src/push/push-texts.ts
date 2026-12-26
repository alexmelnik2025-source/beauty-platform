import type { Locale } from '../generated/prisma/client';
import { alertPushMessage, isAlertType } from '../staff-alerts/alert-push';
import type { NotificationData } from '../common/system.responses';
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
};

/** "Dodaj produkt do wizyty": before the products the client chose, for the salon to put aside. */
const PUT_ASIDE: Record<Locale, string> = {
  pl: 'Odłóż',
  uk: 'Відкласти',
  ru: 'Отложить',
  en: 'Put aside',
  tr: 'Ayır',
  sq: 'Lëri mënjanë',
};

const UPDATES: Record<Locale, string> = {
  pl: 'Nowe powiadomienie',
  uk: 'Нове сповіщення',
  ru: 'Новое уведомление',
  en: 'New notification',
  tr: 'Yeni bildirim',
  sq: 'Njoftim i ri',
};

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
): PushMessage {
  locale = pushLocale(locale);
  const data = (notification.data ?? {}) as Partial<NotificationData>;
  if (isAlertType(notification.type)) {
    const message = alertPushMessage(locale, { ...notification, type: notification.type });
    message.body ||= message.title;
    return message;
  }
  const titles = TITLES[locale];
  const title = Object.hasOwn(titles, notification.type)
    ? titles[notification.type]!
    : UPDATES[locale];
  // 2026-10-31 → 31.10
  const day = data.date ? `${data.date.slice(8, 10)}.${data.date.slice(5, 7)}` : '';
  const when = [day, data.time].filter(Boolean).join(' ');
  const body = pushBody([
    when,
    firstName(data.customerName),
    serviceField(data.serviceName),
    personField(data.staffName),
    { label: PUT_ASIDE[locale], items: data.products ?? [] },
  ]);
  const query = data.date ? `?date=${data.date}` : '';
  return {
    title,
    body: body || title,
    url: `/${locale}/app/calendar${query}`,
    tag: notification.appointmentId ?? undefined,
  };
}
