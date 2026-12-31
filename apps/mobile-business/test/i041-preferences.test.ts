import { expect, it, vi } from 'vitest';
import * as secure from 'expo-secure-store';
import { readOwnCalendar, saveLocale, saveOwnCalendar } from '../src/storage';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-secure-store', () => ({
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));

it('reports failed device writes without blocking later choices', async () => {
  const full = new Error('Storage full');
  vi.mocked(secure.setItemAsync).mockRejectedValueOnce(full);
  vi.mocked(secure.deleteItemAsync).mockRejectedValueOnce(full);
  const results = await Promise.all([
    saveLocale('en'),
    saveOwnCalendar('anna', 'loc', false),
    saveLocale('uk'),
  ]);
  expect(results).toEqual([false, false, true]);
  expect(await readOwnCalendar('anna', 'loc')).toBe(false);
  expect(await saveOwnCalendar('anna', 'loc', true)).toBe(true);
});
