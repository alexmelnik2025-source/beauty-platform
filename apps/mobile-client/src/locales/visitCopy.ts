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
  lt: {
    pastTab: 'Buvę',
    ordersTab: 'Užsakymai',
    calendarOpened: 'Kalendoriaus failas atidarytas.',
    directionsOpened: 'Maršrutas atidarytas.',
    openLinkError: 'Nuorodos atidaryti nepavyko.',
  },
  de: {
    pastTab: 'Frühere',
    ordersTab: 'Bestellungen',
    calendarOpened: 'Die Kalenderdatei ist geöffnet.',
    directionsOpened: 'Die Route ist geöffnet.',
    openLinkError: 'Der Link konnte nicht geöffnet werden.',
  },
  fr: {
    pastTab: 'Passés',
    ordersTab: 'Commandes',
    calendarOpened: 'Le fichier de calendrier est ouvert.',
    directionsOpened: 'L’itinéraire est ouvert.',
    openLinkError: 'Impossible d’ouvrir le lien.',
  },
  es: {
    pastTab: 'Pasadas',
    ordersTab: 'Pedidos',
    calendarOpened: 'Archivo de calendario abierto.',
    directionsOpened: 'Ruta abierta.',
    openLinkError: 'No se ha podido abrir el enlace.',
  },
  it: {
    pastTab: 'Passati',
    ordersTab: 'Ordini',
    calendarOpened: 'File del calendario aperto.',
    directionsOpened: 'Percorso aperto.',
    openLinkError: 'Impossibile aprire il link.',
  },
  pt: {
    pastTab: 'Passadas',
    ordersTab: 'Encomendas',
    calendarOpened: 'Ficheiro de calendário aberto.',
    directionsOpened: 'Percurso aberto.',
    openLinkError: 'Não foi possível abrir a ligação.',
  },
} satisfies Record<
  Locale,
  Record<'pastTab' | 'ordersTab' | 'calendarOpened' | 'directionsOpened' | 'openLinkError', string>
>;
