import type { Locale } from '../api';

export const visitCopy = {
  pl: {
    pastTab: 'Minione',
    ordersTab: 'Zamówienia',
    calendarOpened: 'Otwarto plik kalendarza.',
    directionsOpened: 'Otwarto trasę.',
    openLinkError: 'Nie udało się otworzyć linku.',
  },
  en: {
    pastTab: 'Past',
    ordersTab: 'Orders',
    calendarOpened: 'Calendar file opened.',
    directionsOpened: 'Directions opened.',
    openLinkError: 'Could not open the link.',
  },
  uk: {
    pastTab: 'Минулі',
    ordersTab: 'Замовлення',
    calendarOpened: 'Файл календаря відкрито.',
    directionsOpened: 'Маршрут відкрито.',
    openLinkError: 'Не вдалося відкрити посилання.',
  },
  ru: {
    pastTab: 'Прошедшие',
    ordersTab: 'Заказы',
    calendarOpened: 'Файл календаря открыт.',
    directionsOpened: 'Маршрут открыт.',
    openLinkError: 'Не удалось открыть ссылку.',
  },
  tr: {
    pastTab: 'Geçmiş',
    ordersTab: 'Siparişler',
    calendarOpened: 'Takvim dosyası açıldı.',
    directionsOpened: 'Yol tarifi açıldı.',
    openLinkError: 'Bağlantı açılamadı.',
  },
  sq: {
    pastTab: 'Të kaluara',
    ordersTab: 'Porositë',
    calendarOpened: 'U hap skedari i kalendarit.',
    directionsOpened: 'U hap itinerari.',
    openLinkError: 'Lidhja nuk u hap.',
  },
} satisfies Record<
  Locale,
  Record<'pastTab' | 'ordersTab' | 'calendarOpened' | 'directionsOpened' | 'openLinkError', string>
>;
