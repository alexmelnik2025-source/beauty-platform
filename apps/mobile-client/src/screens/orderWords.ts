import type { Locale, ShippingOrder } from '../api';
import type { Dictionary } from '../i18n';
export const missingOrderEmail = {
  pl: 'Adres e-mail konta jest niedostępny. Możesz złożyć zamówienie.',
  en: 'Account email unavailable. You can still place your order.',
  uk: 'Електронна адреса облікового запису недоступна. Ви можете оформити замовлення.',
  ru: 'Почта аккаунта недоступна. Вы можете оформить заказ.',
  tr: 'Hesabın e-posta adresi mevcut değil. Sipariş verebilirsiniz.',
  sq: 'Emaili i llogarisë nuk është i disponueshëm. Mund ta bëni porosinë.',
} satisfies Record<Locale, string>;

export const orderWords = {
  pl: {
    now: 'Teraz',
    history: 'Historia',
    collect: 'Można odbierać',
    code: 'Kod zamówienia',
    today: 'Dziś',
    at: '{day} o {time}',
    active: 'Aktywne',
    done: 'Zakończone',
    empty: 'Nie masz jeszcze zamówień.',
    preparing: 'Przygotowujemy',
    placed: 'Złożone',
    ready: 'Gotowe do odbioru',
    collected: 'Odebrane',
    show: 'Pokaż kod w salonie',
    due: 'Do zapłaty w salonie',
    route: 'Trasa',
    change: 'Zmień godzinę',
    cancel: 'Anuluj',
    question: 'Anulować zamówienie?',
    confirm: 'Tak, anuluj',
    save: 'Zapisz',
    payment: 'płatność w salonie',
  },
  en: {
    now: 'Now',
    history: 'History',
    collect: 'Ready to collect',
    code: 'Order code',
    today: 'Today',
    at: '{day} at {time}',
    active: 'Active',
    done: 'Completed',
    empty: 'No orders yet.',
    preparing: 'Preparing',
    placed: 'Placed',
    ready: 'Ready for pickup',
    collected: 'Collected',
    show: 'Show this code at the salon',
    due: 'Due at the salon',
    route: 'Directions',
    change: 'Change time',
    cancel: 'Cancel',
    question: 'Cancel this order?',
    confirm: 'Yes, cancel',
    save: 'Save',
    payment: 'pay at the salon',
  },
  uk: {
    now: 'Зараз',
    history: 'Історія',
    collect: 'Можна забирати',
    code: 'Код замовлення',
    today: 'Сьогодні',
    at: '{day} о {time}',
    active: 'Активні',
    done: 'Завершені',
    empty: 'У вас ще немає замовлень.',
    preparing: 'Готуємо',
    placed: 'Оформлено',
    ready: 'Готово до видачі',
    collected: 'Отримано',
    show: 'Покажіть код у салоні',
    due: 'До сплати в салоні',
    route: 'Маршрут',
    change: 'Змінити час',
    cancel: 'Скасувати',
    question: 'Скасувати замовлення?',
    confirm: 'Так, скасувати',
    save: 'Зберегти',
    payment: 'оплата в салоні',
  },
  ru: {
    now: 'Сейчас',
    history: 'История',
    collect: 'Можно забирать',
    code: 'Код заказа',
    today: 'Сегодня',
    at: '{day} в {time}',
    active: 'Активные',
    done: 'Завершённые',
    empty: 'У вас пока нет заказов.',
    preparing: 'Готовим',
    placed: 'Оформлен',
    ready: 'Готов к выдаче',
    collected: 'Получен',
    show: 'Покажите код в салоне',
    due: 'К оплате в салоне',
    route: 'Маршрут',
    change: 'Изменить время',
    cancel: 'Отменить',
    question: 'Отменить заказ?',
    confirm: 'Да, отменить',
    save: 'Сохранить',
    payment: 'оплата в салоне',
  },
  tr: {
    now: 'Şimdi',
    history: 'Geçmiş',
    collect: 'Teslim alabilirsiniz',
    code: 'Sipariş kodu',
    today: 'Bugün',
    at: '{day}, {time}',
    active: 'Aktif',
    done: 'Tamamlanan',
    empty: 'Henüz siparişiniz yok.',
    preparing: 'Hazırlanıyor',
    placed: 'Sipariş verildi',
    ready: 'Teslim almaya hazır',
    collected: 'Teslim alındı',
    show: 'Kodu salonda gösterin',
    due: 'Salonda ödenecek tutar',
    route: 'Yol tarifi',
    change: 'Saati değiştir',
    cancel: 'İptal et',
    question: 'Sipariş iptal edilsin mi?',
    confirm: 'Evet, iptal et',
    save: 'Kaydet',
    payment: 'salonda ödeme',
  },
  sq: {
    now: 'Tani',
    history: 'Historiku',
    collect: 'Mund ta tërheqësh',
    code: 'Kodi i porosisë',
    today: 'Sot',
    at: '{day} në {time}',
    active: 'Aktive',
    done: 'Të përfunduara',
    empty: 'Nuk ke ende porosi.',
    preparing: 'Po përgatitet',
    placed: 'Porositur',
    ready: 'Gati për tërheqje',
    collected: 'Tërhequr',
    show: 'Trego kodin në sallon',
    due: 'Për pagesë në sallon',
    route: 'Itinerari',
    change: 'Ndrysho orën',
    cancel: 'Anulo',
    question: 'Ta anulosh porosinë?',
    confirm: 'Po, anulo',
    save: 'Ruaj',
    payment: 'pagesë në sallon',
  },
};
export const isActive = (o: Pick<ShippingOrder, 'status'>) =>
  o.status !== 'cancelled' && o.status !== 'delivered';
export const orderCode = (id: string) => id.slice(0, 8).toUpperCase();
export function statusText(
  order: Pick<ShippingOrder, 'pickupAt' | 'status'>,
  locale: Locale,
  t: Dictionary,
) {
  const w = orderWords[locale];
  if (order.pickupAt) {
    if (order.status === 'accepted') return w.ready;
    if (order.status === 'delivered') return w.collected;
    if (order.status === 'new') return w.preparing;
  }
  return t.shipping[order.status];
}

/** The three steps of an order and the one it has reached. */
export function orderStages(
  order: Pick<ShippingOrder, 'pickupAt' | 'status'>,
  locale: Locale,
  t: Dictionary,
) {
  const w = orderWords[locale];
  if (order.pickupAt) {
    return {
      labels: [w.placed, w.ready, w.collected],
      step: order.status === 'accepted' ? 1 : order.status === 'delivered' ? 2 : 0,
    };
  }
  return {
    labels: [w.placed, t.shipping.shipped, t.shipping.delivered],
    step: order.status === 'shipped' ? 1 : order.status === 'delivered' ? 2 : 0,
  };
}
