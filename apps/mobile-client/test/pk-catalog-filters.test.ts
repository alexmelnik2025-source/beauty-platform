import { expect, it, vi } from 'vitest';
import { availableOptions } from '../src/screens/CatalogScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({ catalogLanguagesStore: {} }));

it('lists only available options in display order, including after counts change', () => {
  const options = ['pl', 'uk', 'ru', 'be', 'en'];
  expect(availableOptions(options, {})).toEqual([]);
  expect(availableOptions(options, { en: 2, uk: 3, pl: 0 })).toEqual(['uk', 'en']);
  expect(availableOptions(options, { uk: 0, pl: 1 })).toEqual(['pl']);
});
