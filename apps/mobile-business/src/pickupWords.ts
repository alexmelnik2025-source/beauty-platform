import { DICTIONARIES, LOCALES, type Dictionary } from './i18n';

export const pickupWords = {
  pl: { label: 'Odbiór', hand: 'Wydaj i przyjmij płatność', payment: 'Płatność w salonie' },
  en: { label: 'Pickup', hand: 'Hand over and collect payment', payment: 'Pay at the salon' },
  uk: { label: 'Самовивіз', hand: 'Видати й прийняти оплату', payment: 'Оплата в салоні' },
  ru: { label: 'Самовывоз', hand: 'Выдать и принять оплату', payment: 'Оплата в салоне' },
  tr: { label: 'Teslim alma', hand: 'Teslim et ve ödemeyi al', payment: 'Salonda ödeme' },
  sq: { label: 'Tërheqja', hand: 'Dorëzo dhe merr pagesën', payment: 'Pagesa në sallon' },
};

export function pickupLabel(t: Dictionary) {
  return pickupWords[LOCALES.find((locale) => DICTIONARIES[locale] === t) ?? 'pl'].label;
}

export const pickupDesk = {
  pl: {
    ready: 'Gotowe do odbioru',
    code: 'Kod zamówienia',
    missing: 'Nie znaleziono zamówienia. Sprawdź kod.',
  },
  en: {
    ready: 'Ready for pickup',
    code: 'Order code',
    missing: 'Order not found. Check the code.',
  },
  ru: { ready: 'Готово к выдаче', code: 'Код заказа', missing: 'Заказ не найден. Проверьте код.' },
  uk: {
    ready: 'Готово до видачі',
    code: 'Код замовлення',
    missing: 'Замовлення не знайдено. Перевірте код.',
  },
  tr: {
    ready: 'Teslim almaya hazır',
    code: 'Sipariş kodu',
    missing: 'Sipariş bulunamadı. Kodu kontrol edin.',
  },
  sq: {
    ready: 'Gati për tërheqje',
    code: 'Kodi i porosisë',
    missing: 'Porosia nuk u gjet. Kontrollo kodin.',
  },
};
