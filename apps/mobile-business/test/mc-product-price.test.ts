import { expect, it, vi } from 'vitest';
import { parseProductPrice } from '../src/screens/ProductListSection';

vi.mock('react-native', () => vi.importActual('react-native-web'));

it.each([
  ['', null],
  ['  ', null],
  ['0', 0],
  ['0,01', 1],
  ['12.34', 1234],
  ['12,345', null],
] as const)('parses the required selling price %j as %s grosze', (input, expected) => {
  expect(parseProductPrice(input)).toBe(expected);
});
