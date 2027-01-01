import type { Locale } from './api';
import { DICTIONARIES, LOCALES, type Dictionary } from './i18n';

const words = {
  pl: {
    invalidDate: 'Nieprawidłowa data wizyty',
    invalidWindow: 'Nieprawidłowy przedział godzin',
    allDay: 'cały dzień',
    offered: 'Termin {time} trzymany do {until}',
    booked: 'Zarezerwowano z listy',
  },
  en: {
    invalidDate: 'Invalid appointment date',
    invalidWindow: 'Invalid time range',
    allDay: 'all day',
    offered: 'Slot {time} held until {until}',
    booked: 'Booked from the waitlist',
  },
  uk: {
    invalidDate: 'Неправильна дата запису',
    invalidWindow: 'Неправильний проміжок часу',
    allDay: 'увесь день',
    offered: 'Час {time} утримується до {until}',
    booked: 'Заброньовано зі списку очікування',
  },
  ru: {
    invalidDate: 'Неверная дата записи',
    invalidWindow: 'Неверный интервал времени',
    allDay: 'весь день',
    offered: 'Время {time} удерживается до {until}',
    booked: 'Записан из листа ожидания',
  },
  lt: {
    invalidDate: 'Neteisinga vizito data',
    invalidWindow: 'Neteisingas laiko intervalas',
    allDay: 'visa diena',
    offered: 'Laikas {time} laikomas iki {until}',
    booked: 'Užregistruota iš sąrašo',
  },
  de: {
    invalidDate: 'Ungültiges Termindatum',
    invalidWindow: 'Ungültiger Zeitraum',
    allDay: 'ganzer Tag',
    offered: 'Termin {time} reserviert bis {until}',
    booked: 'Von der Warteliste gebucht',
  },
  fr: {
    invalidDate: 'Date de rendez-vous invalide',
    invalidWindow: 'Plage horaire invalide',
    allDay: 'toute la journée',
    offered: 'Créneau {time} réservé jusqu’à {until}',
    booked: 'Réservé depuis la liste',
  },
  es: {
    invalidDate: 'Fecha de cita no válida',
    invalidWindow: 'Franja horaria no válida',
    allDay: 'todo el día',
    offered: 'Hora {time} reservada hasta {until}',
    booked: 'Reservado desde la lista',
  },
  it: {
    invalidDate: 'Data dell’appuntamento non valida',
    invalidWindow: 'Fascia oraria non valida',
    allDay: 'tutto il giorno',
    offered: 'Orario {time} riservato fino a {until}',
    booked: 'Prenotato dalla lista',
  },
  pt: {
    invalidDate: 'Data de marcação inválida',
    invalidWindow: 'Intervalo de horas inválido',
    allDay: 'todo o dia',
    offered: 'Horário {time} reservado até {until}',
    booked: 'Marcado a partir da lista',
  },
} satisfies Record<
  Locale,
  { invalidDate: string; invalidWindow: string; allDay: string; offered: string; booked: string }
>;

export function waitlistWords(t: Dictionary) {
  return words[LOCALES.find((locale) => DICTIONARIES[locale].waitlist === t.waitlist) ?? 'pl'];
}
