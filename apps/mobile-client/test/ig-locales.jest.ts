import { expect, it } from '@jest/globals';
import type { Locale } from '../src/api';
import { dayCount } from '../src/locales/dayCount';
import { placeWords } from '../src/screens/home/placeWords';

const places = {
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
  lt: [
    'Vieta',
    'keisti',
    'Netoli manęs',
    'Kitas miestas ar rajonas',
    'Neseniai naudoti',
    'Uždaryti',
  ],
  de: [
    'Standort',
    'ändern',
    'In meiner Nähe',
    'Andere Stadt oder Stadtteil',
    'Zuletzt gewählt',
    'Schließen',
  ],
  fr: ['Lieu', 'modifier', 'Près de moi', 'Autre ville ou quartier', 'Récents', 'Fermer'],
  es: ['Ubicación', 'cambiar', 'Cerca de mí', 'Otra ciudad o barrio', 'Recientes', 'Cerrar'],
  it: ['Posizione', 'cambia', 'Vicino a me', 'Altra città o quartiere', 'Recenti', 'Chiudi'],
  pt: ['Localização', 'alterar', 'Perto de mim', 'Outra cidade ou bairro', 'Recentes', 'Fechar'],
} satisfies Partial<Record<Locale, [string, string, string, string, string, string]>>;

it.each(Object.keys(places) as (keyof typeof places)[])(
  'maps each place picker action in %s',
  (locale) => {
    const [location, change, near, search, recent, close] = places[locale];
    expect(placeWords(locale)).toEqual({ location, change, near, search, recent, close });
  },
);

it.each([
  ['pl', { one: 'dzień', other: 'dni' }, 'dzień', 'dni', 'dni'],
  ['en', { one: 'day', other: 'days' }, 'day', 'days', 'days'],
  ['uk', { one: 'день', few: 'дні', other: 'днів' }, 'день', 'дні', 'днів'],
  ['ru', { one: 'день', few: 'дня', other: 'дней' }, 'день', 'дня', 'дней'],
  ['tr', { other: 'gün' }, 'gün', 'gün', 'gün'],
  ['sq', { other: 'ditë' }, 'ditë', 'ditë', 'ditë'],
  ['lt', { one: 'dieną', few: 'dienas', other: 'dienų' }, 'dieną', 'dienas', 'dienų'],
] satisfies Array<[Locale, Parameters<typeof dayCount>[2], string, string, string]>)(
  'keeps the placeholder and fills missing day forms in %s',
  (locale, units, one, few, other) => {
    expect(dayCount(locale, '({days})', units)).toEqual({
      locale,
      one: `({days} ${one})`,
      few: `({days} ${few})`,
      other: `({days} ${other})`,
    });
  },
);

it.each(['', 'Today'])('leaves a template without a placeholder unchanged (%j)', (template) => {
  expect(dayCount('en', template, { one: 'day', other: 'days' })).toEqual({
    locale: 'en',
    one: template,
    few: template,
    other: template,
  });
});
