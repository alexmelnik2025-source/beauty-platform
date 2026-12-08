import type { Locale } from '../generated/prisma/client';
import { alertPushMessage, isAlertType } from '../staff-alerts/alert-push';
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

/** What the notification feed stores in `data` (see NotificationsService). */
interface FeedData {
  date?: string;
  time?: string;
  serviceName?: string;
  staffName?: string;
  customerName?: string | null;
  products?: string[];
}

/**
 * The push text for a feed notification, in the user's language. It shows on a lock
 * screen, so it carries what the feed shows and nothing more: no phone, no email.
 */
export function pushMessage(
  locale: Locale,
  notification: { type: string; appointmentId: string | null; data: unknown },
): PushMessage {
  // Automation (owner 08.12.2026): the salon's own alerts have their own words.
  if (isAlertType(notification.type)) {
    return alertPushMessage(locale, { ...notification, type: notification.type });
  }
  const data = (notification.data ?? {}) as FeedData;
  const title = TITLES[locale][notification.type] ?? 'GESTALT';
  // 2026-10-31 → 31.10
  const day = data.date ? `${data.date.slice(8, 10)}.${data.date.slice(5, 7)}` : '';
  const when = [day, data.time].filter(Boolean).join(' ');
  const body = [
    when,
    data.customerName,
    data.serviceName,
    data.staffName,
    data.products?.length ? `${PUT_ASIDE[locale]}: ${data.products.join(', ')}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const query = data.date ? `?date=${data.date}` : '';
  return {
    title,
    body,
    url: `/${locale}/app/calendar${query}`,
    tag: notification.appointmentId ?? undefined,
  };
}
