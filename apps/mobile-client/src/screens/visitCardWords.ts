import type { Locale } from '../api';

const missingStaffName = {
  pl: 'Brak imienia mistrza',
  en: 'Specialist name unavailable',
  uk: 'Ім’я майстра недоступне',
  ru: 'Имя мастера недоступно',
  tr: 'Uzmanın adı mevcut değil',
  sq: 'Emri i specialistit nuk është i disponueshëm',
} satisfies Record<Locale, string>;

export function visitStaffName(value: unknown, locale: Locale) {
  return typeof value === 'string' && value.trim() ? value : missingStaffName[locale];
}

export const missingCalendarLink = {
  pl: 'Link do kalendarza jest niedostępny.',
  en: 'The calendar link is unavailable.',
  uk: 'Посилання на календар недоступне.',
  ru: 'Ссылка на календарь недоступна.',
  tr: 'Takvim bağlantısı kullanılamıyor.',
  sq: 'Lidhja e kalendarit nuk është e disponueshme.',
} satisfies Record<Locale, string>;

/** The short words of an upcoming visit: everything important fits the first screen. */
export const visitCardWords = {
  pl: {
    updated: 'Aktualne dane wizyty',
    route: 'Trasa',
    call: 'Zadzwoń',
    calendar: 'Do kalendarza',
    changeUntil: 'Zmiana lub odwołanie do {when}',
    payment: 'Płatność',
    toPay: 'Do zapłaty w salonie',
    wishes: 'Życzenia',
    add: 'Dodaj',
    save: 'Zapisz',
    unsaved: 'Zapisać zmiany?',
    discard: 'Nie zapisuj',
  },
  en: {
    updated: 'Current visit details',
    route: 'Directions',
    call: 'Call',
    calendar: 'To calendar',
    changeUntil: 'Change or cancel until {when}',
    payment: 'Payment',
    toPay: 'To pay at the salon',
    wishes: 'Wishes',
    add: 'Add',
    save: 'Save',
    unsaved: 'Save your changes?',
    discard: 'Don’t save',
  },
  uk: {
    updated: 'Актуальні дані візиту',
    route: 'Маршрут',
    call: 'Подзвонити',
    calendar: 'У календар',
    changeUntil: 'Змінити або скасувати до {when}',
    payment: 'Оплата',
    toPay: 'До сплати в салоні',
    wishes: 'Побажання',
    add: 'Додати',
    save: 'Зберегти',
    unsaved: 'Зберегти зміни?',
    discard: 'Не зберігати',
  },
  ru: {
    updated: 'Текущие данные визита',
    route: 'Маршрут',
    call: 'Позвонить',
    calendar: 'В календарь',
    changeUntil: 'Изменить или отменить до {when}',
    payment: 'Оплата',
    toPay: 'К оплате в салоне',
    wishes: 'Пожелания',
    add: 'Добавить',
    save: 'Сохранить',
    unsaved: 'Сохранить изменения?',
    discard: 'Не сохранять',
  },
  tr: {
    updated: 'Güncel randevu bilgileri',
    route: 'Yol tarifi',
    call: 'Ara',
    calendar: 'Takvime ekle',
    changeUntil: 'Değişiklik veya iptal için son saat: {when}',
    payment: 'Ödeme',
    toPay: 'Salonda ödenecek',
    wishes: 'İstekler',
    add: 'Ekle',
    save: 'Kaydet',
    unsaved: 'Değişiklikler kaydedilsin mi?',
    discard: 'Kaydetme',
  },
  sq: {
    updated: 'Të dhënat aktuale të vizitës',
    route: 'Rruga',
    call: 'Telefono',
    calendar: 'Në kalendar',
    changeUntil: 'Ndrysho ose anulo deri më {when}',
    payment: 'Pagesa',
    toPay: 'Për të paguar në sallon',
    wishes: 'Dëshirat',
    add: 'Shto',
    save: 'Ruaj',
    unsaved: 'Të ruhen ndryshimet?',
    discard: 'Mos i ruaj',
  },
} satisfies Record<
  Locale,
  Record<
    | 'updated'
    | 'route'
    | 'call'
    | 'calendar'
    | 'changeUntil'
    | 'payment'
    | 'toPay'
    | 'wishes'
    | 'add'
    | 'save'
    | 'unsaved'
    | 'discard',
    string
  >
>;
