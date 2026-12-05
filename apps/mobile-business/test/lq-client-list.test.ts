import { expect, it, vi } from 'vitest';
import { clientPageHint } from '../src/screens/ClientsScreen';
import { pl } from '../src/locales/pl';

vi.mock('react-native', () => vi.importActual('react-native-web'));

it('reports the loaded count until the final page and omits the hint for search results', () => {
  expect(clientPageHint(pl.clients.first, 100, true, '')).toContain('100');
  expect(clientPageHint(pl.clients.first, 101, false, '')).toBe('');
  expect(clientPageHint(pl.clients.first, 50, true, 'Łukasz')).toBe('');
});
