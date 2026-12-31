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
} satisfies Record<Locale, ReturnType<typeof mapWords>>;

const locales = Object.keys(mapLabels) as Locale[];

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
