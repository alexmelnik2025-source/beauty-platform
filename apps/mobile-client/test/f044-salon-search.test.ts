import { expect, it, vi } from 'vitest';
import { catalogPageAction } from '../src/screens/CatalogScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({}));

it.each([
  [1, 2, 'replace'],
  [2, 2, 'append'],
  [2, 0, 'replace'],
  [2, 1, 'restart'],
  [4, 2, 'restart'],
] as const)('page %i of %i should %s the salon results', (page, pageCount, action) => {
  expect(catalogPageAction(page, pageCount)).toBe(action);
});
