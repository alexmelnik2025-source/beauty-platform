import { expect, it, jest } from '@jest/globals';
import type { Locale } from '../src/api';
import { mapWords } from '../src/mapWords';
import { pluralForm } from '../src/plural';
import { placeWords } from '../src/screens/home/placeWords';

const mapLabels = {
  pl: {
    zoomIn: 'Przybliż mapę',
    zoomOut: 'Oddal mapę',
    locate: 'Pokaż, gdzie jestem',
    here: 'Tu jesteś',
  },
  en: { zoomIn: 'Zoom in', zoomOut: 'Zoom out', locate: 'Show where I am', here: 'You are here' },
  uk: {
    zoomIn: 'Наблизити мапу',
    zoomOut: 'Віддалити мапу',
    locate: 'Показати, де я',
    here: 'Ви тут',
  },
  ru: {
    zoomIn: 'Приблизить карту',
    zoomOut: 'Отдалить карту',
    locate: 'Показать, где я',
    here: 'Вы здесь',
  },
  tr: {
    zoomIn: 'Haritayı yakınlaştır',
    zoomOut: 'Haritayı uzaklaştır',
    locate: 'Konumumu göster',
    here: 'Buradasınız',
  },
  sq: {
    zoomIn: 'Zmadho hartën',
    zoomOut: 'Zvogëlo hartën',
    locate: 'Trego ku jam',
    here: 'Jeni këtu',
  },
  lt: {
    zoomIn: 'Priartinti žemėlapį',
    zoomOut: 'Atitolinti žemėlapį',
    locate: 'Rodyti, kur esu',
    here: 'Jūs esate čia',
  },
  de: {
    zoomIn: 'Karte vergrößern',
    zoomOut: 'Karte verkleinern',
    locate: 'Meinen Standort zeigen',
    here: 'Sie sind hier',
  },
  fr: {
    zoomIn: 'Zoomer sur la carte',
    zoomOut: 'Dézoomer la carte',
    locate: 'Afficher ma position',
    here: 'Vous êtes ici',
  },
  es: {
    zoomIn: 'Acercar el mapa',
    zoomOut: 'Alejar el mapa',
    locate: 'Mostrar dónde estoy',
    here: 'Está aquí',
  },
  it: {
    zoomIn: 'Ingrandisci mappa',
    zoomOut: 'Riduci mappa',
    locate: 'Mostra dove sono',
    here: 'Lei è qui',
  },
  pt: {
    zoomIn: 'Aproximar o mapa',
    zoomOut: 'Afastar o mapa',
    locate: 'Mostrar onde estou',
    here: 'Está aqui',
  },
} satisfies Partial<Record<Locale, ReturnType<typeof mapWords>>>;

const locales = Object.keys(mapLabels) as (keyof typeof mapLabels)[];

it.each(locales)(
  'assigns the correct labels to map controls and the position marker in %s',
  (locale) => {
    expect(mapWords(locale)).toStrictEqual(mapLabels[locale]);
  },
);

it.each(locales)(
  'keeps map and place labels intact when a caller removes a key in %s',
  (locale) => {
    const map = mapWords(locale);
    const place = placeWords(locale);
    const { near } = place;
    expect(near).toBeTruthy();
    Reflect.deleteProperty(map, 'locate');
    Reflect.deleteProperty(place, 'near');
    expect(map).not.toHaveProperty('locate');
    expect(place).not.toHaveProperty('near');
    expect(mapWords(locale).locate).toBe(mapLabels[locale].locate);
    expect(placeWords(locale).near).toBe(near);
  },
);

it.each(locales)('uses the same plural form for both signs in %s', (locale) => {
  for (const count of [0, 1, 2, 5, 21, 112]) {
    expect(pluralForm(locale, -count)).toBe(pluralForm(locale, count));
  }
});

it('omits web wrapping keys when the platform has no OS key', () => {
  jest.isolateModules(() => {
    jest.doMock('react-native', () => ({ Platform: {} }));
    const { wrapText } = jest.requireActual<typeof import('../src/screens/profile/text')>(
      '../src/screens/profile/text',
    );
    expect(wrapText).not.toHaveProperty('whiteSpace');
    expect(wrapText).not.toHaveProperty('overflowWrap');
  });
});
