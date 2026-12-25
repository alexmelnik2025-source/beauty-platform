import type { Locale, ShippingOrder } from '../api';
import { formatInstant } from '../format';
import { fill } from '../i18n';

export const pickupWords = {
  pl: {
    margin: '±15 min',
    day: 'Dzień odbioru',
    time: 'Godzina odbioru',
    submit: 'Zamów · odbiorę w punkcie',
    empty: 'Brak dostępnych godzin odbioru.',
    expired: 'Wybierz inną godzinę odbioru.',
    confirmation: 'Odbiór {day} ok. {time} (±15 min) · płatność na miejscu',
  },
  en: {
    margin: '±15 min',
    day: 'Pickup day',
    time: 'Pickup time',
    submit: 'Order · pick up at the collection point',
    empty: 'No pickup times available.',
    expired: 'Choose a different pickup time.',
    confirmation: 'Pickup on {day} around {time} (±15 min) · pay on pickup',
  },
  uk: {
    margin: '±15 хв',
    day: 'День самовивозу',
    time: 'Час самовивозу',
    submit: 'Замовити · заберу в пункті',
    empty: 'Немає доступного часу для самовивозу.',
    expired: 'Виберіть інший час самовивозу.',
    confirmation: 'Самовивіз {day} близько {time} (±15 хв) · оплата на місці',
  },
  ru: {
    margin: '±15 мин',
    day: 'День самовывоза',
    time: 'Время самовывоза',
    submit: 'Заказать · заберу в пункте',
    empty: 'Нет доступного времени для самовывоза.',
    expired: 'Выберите другое время самовывоза.',
    confirmation: 'Самовывоз {day} около {time} (±15 мин) · оплата на месте',
  },
  tr: {
    margin: '±15 dk',
    day: 'Teslim alma günü',
    time: 'Teslim alma saati',
    submit: 'Sipariş ver · teslim noktasından alacağım',
    empty: 'Uygun teslim alma saati yok.',
    expired: 'Başka bir teslim alma saati seçin.',
    confirmation: 'Teslim alma {day} saat {time} civarında (±15 dk) · yerinde ödeme',
  },
  sq: {
    margin: '±15 min',
    day: 'Dita e tërheqjes',
    time: 'Ora e tërheqjes',
    submit: 'Porosit · do ta marr në pikë',
    empty: 'Nuk ka orare të lira për tërheqje.',
    expired: 'Zgjidhni një orar tjetër për tërheqje.',
    confirmation: 'Tërheqja më {day} rreth orës {time} (±15 min) · pagesë në vend',
  },
} satisfies Record<
  Locale,
  Record<'margin' | 'day' | 'time' | 'submit' | 'empty' | 'expired' | 'confirmation', string>
>;

export function pickupMessage(order: ShippingOrder, locale: Locale) {
  const { pickupAt, pickupTimezone: timeZone } = order;
  if (!pickupAt || !timeZone) return '';
  return fill(pickupWords[locale].confirmation, {
    day: formatInstant(pickupAt, locale, { timeZone, day: 'numeric', month: 'long' }),
    time: formatInstant(pickupAt, locale, {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }),
  });
}
