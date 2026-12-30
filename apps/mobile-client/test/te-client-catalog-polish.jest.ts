import { expect, jest, test } from '@jest/globals';
import { catalogCount } from '../src/screens/CatalogScreen';
import { catalogFilters } from '../src/locales/catalogFilters';

jest.mock('../src/screens/home/icons/location-arrow.png', () => 1);

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/storage', () => ({}));

test.each(['pl', 'ru'] as const)(
  'only positive filter and result counts are announced in %s',
  (locale) => {
    for (const label of Object.values(catalogFilters[locale])) {
      expect(catalogCount(label, 0)).toBe(label);
      expect(catalogCount(label, 2)).toBe(label + ' (2)');
    }
  },
);
