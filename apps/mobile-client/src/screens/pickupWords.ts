import type { Locale, ShippingOrder } from '../api';
import { formatInstant } from '../format';
import { fill } from '../i18n';

export const pickupWords = {
  pl: {
    margin: '±15 min',
    day: 'Dzień odbioru',
    time: 'Godzina odbioru',
    empty: 'Brak dostępnych godzin odbioru.',
    expired: 'Wybierz inną godzinę odbioru.',
    confirmation: 'Odbiór {day} ok. {time} (±15 min) · płatność na miejscu',
  },
  en: {
    margin: '±15 min',
    day: 'Pickup day',
    time: 'Pickup time',
    empty: 'No pickup times available.',
    expired: 'Choose a different pickup time.',
    confirmation: 'Pickup on {day} around {time} (±15 min) · pay on pickup',
  },
  uk: {
    margin: '±15 хв',
    day: 'День самовивозу',
    time: 'Час самовивозу',
    empty: 'Немає доступного часу для самовивозу.',
    expired: 'Виберіть інший час самовивозу.',
    confirmation: 'Самовивіз {day} близько {time} (±15 хв) · оплата на місці',
  },
  ru: {
    margin: '±15 мин',
    day: 'День самовывоза',
    time: 'Время самовывоза',
    empty: 'Нет доступного времени для самовывоза.',
    expired: 'Выберите другое время самовывоза.',
    confirmation: 'Самовывоз {day} около {time} (±15 мин) · оплата на месте',
  },
  tr: {
    margin: '±15 dk',
    day: 'Teslim alma günü',
    time: 'Teslim alma saati',
    empty: 'Uygun teslim alma saati yok.',
    expired: 'Başka bir teslim alma saati seçin.',
    confirmation: 'Teslim alma {day} saat {time} civarında (±15 dk) · yerinde ödeme',
  },
  sq: {
    margin: '±15 min',
    day: 'Dita e tërheqjes',
    time: 'Ora e tërheqjes',
    empty: 'Nuk ka orare të lira për tërheqje.',
    expired: 'Zgjidhni një orar tjetër për tërheqje.',
    confirmation: 'Tërheqja më {day} rreth orës {time} (±15 min) · pagesë në vend',
  },
  lt: {
    margin: '±15 min.',
    day: 'Atsiėmimo diena',
    time: 'Atsiėmimo laikas',
    empty: 'Laisvų atsiėmimo laikų nėra.',
    expired: 'Pasirinkite kitą atsiėmimo laiką.',
    confirmation: 'Atsiėmimas {day} apie {time} (±15 min.) · mokėjimas vietoje',
  },
  de: {
    margin: '±15 Min.',
    day: 'Abholtag',
    time: 'Abholzeit',
    empty: 'Keine Abholzeiten verfügbar.',
    expired: 'Wählen Sie eine andere Abholzeit.',
    confirmation: 'Abholung am {day} gegen {time} Uhr (±15 Min.) · Zahlung vor Ort',
  },
  fr: {
    margin: '±15 min',
    day: 'Jour du retrait',
    time: 'Heure du retrait',
    empty: 'Aucune heure de retrait disponible.',
    expired: 'Choisissez une autre heure de retrait.',
    confirmation: 'Retrait le {day} vers {time} (±15 min) · paiement sur place',
  },
  es: {
    margin: '±15 min',
    day: 'Día de recogida',
    time: 'Hora de recogida',
    empty: 'No hay horas de recogida disponibles.',
    expired: 'Elija otra hora de recogida.',
    confirmation: 'Recogida el {day} hacia las {time} (±15 min) · pago en el local',
  },
  it: {
    margin: '±15 min',
    day: 'Giorno del ritiro',
    time: 'Ora del ritiro',
    empty: 'Nessun orario di ritiro disponibile.',
    expired: 'Scelga un altro orario di ritiro.',
    confirmation: 'Ritiro il {day} verso le {time} (±15 min) · pagamento in sede',
  },
  pt: {
    margin: '±15 min',
    day: 'Dia do levantamento',
    time: 'Hora do levantamento',
    empty: 'Sem horas de levantamento disponíveis.',
    expired: 'Escolha outra hora de levantamento.',
    confirmation: 'Levantamento a {day} por volta das {time} (±15 min) · pagamento no local',
  },
} satisfies Record<
  Locale,
  Record<'margin' | 'day' | 'time' | 'empty' | 'expired' | 'confirmation', string>
>;

export function pickupMessage(order: ShippingOrder, locale: Locale) {
  const { pickupAt, pickupTimezone: timeZone } = order;
  if (!pickupAt || typeof timeZone !== 'string' || !timeZone) return '';
  const day = formatInstant(pickupAt, locale, { timeZone, day: 'numeric', month: 'long' });
  const time = formatInstant(pickupAt, locale, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  if (day === '—' || time === '—') return '';
  return fill(pickupWords[locale].confirmation, { day, time });
}
