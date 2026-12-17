import type { Locale } from '../api';

export const bookingProductsWords = {
  pl: {
    one: 'Dodać {name}, którym Cię stylizowaliśmy ostatnio?',
    many: 'Dodać produkty z ostatniej wizyty?',
    add: 'Dodaj',
    remove: 'Usuń',
    delivery: 'Zamów z dostawą',
    back: 'Wróć do wizyty',
  },
  en: {
    one: 'Add {name}, which we used to style your hair last time?',
    many: 'Add products from your last visit?',
    add: 'Add',
    remove: 'Remove',
    delivery: 'Order for delivery',
    back: 'Back to visit',
  },
  uk: {
    one: 'Додати {name}, яким ми робили укладку минулого разу?',
    many: 'Додати засоби з минулого візиту?',
    add: 'Додати',
    remove: 'Прибрати',
    delivery: 'Замовити з доставкою',
    back: 'Назад до візиту',
  },
  ru: {
    one: 'Добавить {name}, которым мы делали укладку в прошлый раз?',
    many: 'Добавить средства с прошлого визита?',
    add: 'Добавить',
    remove: 'Убрать',
    delivery: 'Заказать с доставкой',
    back: 'Вернуться к визиту',
  },
  tr: {
    one: 'Geçen sefer saçınıza şekil vermek için kullandığımız {name} eklensin mi?',
    many: 'Son ziyaretinizde kullandığımız ürünler eklensin mi?',
    add: 'Ekle',
    remove: 'Kaldır',
    delivery: 'Kuryeyle sipariş ver',
    back: 'Randevuya dön',
  },
  sq: {
    one: 'Ta shtojmë {name}, që përdorëm për stilimin tënd herën e fundit?',
    many: 'Të shtojmë produktet nga vizita e fundit?',
    add: 'Shto',
    remove: 'Hiq',
    delivery: 'Porosit me dërgesë',
    back: 'Kthehu te vizita',
  },
} satisfies Record<Locale, Record<'one' | 'many' | 'add' | 'remove' | 'delivery' | 'back', string>>;
