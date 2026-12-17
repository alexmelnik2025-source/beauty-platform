import type { Locale, ShippingOrder } from '../api';
import { formatInstant } from '../format';
import { fill } from '../i18n';

export const pickupWords = {
  pl: {
    day: 'Dzień odbioru',
    time: 'Godzina odbioru',
    submit: 'Zamawiam, płacę w salonie',
    empty: 'Brak dostępnych godzin odbioru.',
    expired: 'Wybierz inną godzinę odbioru.',
    confirmation: 'Odbiór {day} ok. {time} (±15 min) · płatność w salonie',
  },
  en: {
    day: 'Pickup day',
    time: 'Pickup time',
    submit: 'Order and pay at the salon',
    empty: 'No pickup times available.',
    expired: 'Choose a different pickup time.',
    confirmation: 'Pickup on {day} around {time} (±15 min) · pay at the salon',
  },
  uk: {
    day: 'День самовивозу',
    time: 'Час самовивозу',
    submit: 'Замовляю, сплачу в салоні',
    empty: 'Немає доступного часу для самовивозу.',
    expired: 'Виберіть інший час самовивозу.',
    confirmation: 'Самовивіз {day} близько {time} (±15 хв) · оплата в салоні',
  },
  ru: {
    day: 'День самовывоза',
    time: 'Время самовывоза',
    submit: 'Заказываю, оплачу в салоне',
    empty: 'Нет доступного времени для самовывоза.',
    expired: 'Выберите другое время самовывоза.',
    confirmation: 'Самовывоз {day} около {time} (±15 мин) · оплата в салоне',
  },
  tr: {
    day: 'Teslim alma günü',
    time: 'Teslim alma saati',
    submit: 'Sipariş veriyorum, salonda ödeyeceğim',
    empty: 'Uygun teslim alma saati yok.',
    expired: 'Başka bir teslim alma saati seçin.',
    confirmation: 'Teslim alma {day} saat {time} civarında (±15 dk) · ödeme salonda',
  },
  sq: {
    day: 'Dita e tërheqjes',
    time: 'Ora e tërheqjes',
    submit: 'Porosis, paguaj në sallon',
    empty: 'Nuk ka orare të lira për tërheqje.',
    expired: 'Zgjidhni një orar tjetër për tërheqje.',
    confirmation: 'Tërheqja më {day} rreth orës {time} (±15 min) · pagesa në sallon',
  },
} satisfies Record<
  Locale,
  Record<'day' | 'time' | 'submit' | 'empty' | 'expired' | 'confirmation', string>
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
