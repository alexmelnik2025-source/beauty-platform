import type { Locale } from '../../api';

const labels = {
  pl: [
    'Lokalizacja',
    'zmień',
    'W pobliżu mnie',
    'Inne miasto lub dzielnica',
    'Ostatnie',
    'Zamknij',
  ],
  en: ['Location', 'change', 'Near me', 'Another city or district', 'Recent', 'Close'],
  uk: ['Місце', 'змінити', 'Поруч зі мною', 'Інше місто або район', 'Останні', 'Закрити'],
  ru: ['Место', 'изменить', 'Рядом со мной', 'Другой город или район', 'Недавние', 'Закрыть'],
  tr: ['Konum', 'değiştir', 'Yakınımda', 'Başka şehir veya ilçe', 'Son yerler', 'Kapat'],
  sq: ['Vendndodhja', 'ndrysho', 'Pranë meje', 'Qytet ose lagje tjetër', 'Të fundit', 'Mbyll'],
} satisfies Record<Locale, [string, string, string, string, string, string]>;

export function placeWords(locale: Locale) {
  const [location, change, near, search, recent, close] = labels[locale];
  return { location, change, near, search, recent, close };
}
