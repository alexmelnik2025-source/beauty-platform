import { expect, it, vi } from 'vitest';
import { catalogEmptyMessage } from '../src/screens/CatalogScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({ catalogLanguagesStore: {} }));

it('only attributes missing salons to a language when that filter is active', () => {
  expect(catalogEmptyMessage('', false, [])).toBe('noMatch');
  expect(catalogEmptyMessage('', false, ['uk'])).toBe('empty');
  expect(catalogEmptyMessage('', true, ['uk'])).toBe('openNowEmpty');
  expect(catalogEmptyMessage('Łódź', true, ['uk'])).toBe('noMatch');
});
