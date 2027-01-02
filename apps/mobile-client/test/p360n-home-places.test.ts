import { afterEach, expect, it, vi } from 'vitest';
import { clientLocation } from '../src/clientLocation';
import { matchingPlaces, recentPlaces } from '../src/screens/home/homePlaces';
import { homePosition, savedPlaces, savePlaces } from '../src/screens/home/homePosition';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/clientLocation', () => ({ clientLocation: vi.fn(async () => null) }));
afterEach(() => vi.unstubAllGlobals());

it('remembers the permission attempt in memory when both storage operations throw', async () => {
  const blocked = () => {
    throw new Error('Storage disabled');
  };
  const getItem = vi.fn(blocked);
  const setItem = vi.fn(blocked);
  vi.stubGlobal('localStorage', { getItem, setItem });

  await expect(homePosition()).resolves.toBeNull();
  await expect(homePosition()).resolves.toBeNull();
  expect(vi.mocked(clientLocation).mock.calls).toEqual([[true], [false]]);
  expect(getItem).toHaveBeenCalledTimes(1);
  expect(setItem).toHaveBeenCalledTimes(1);
});

it('recovers after a failed read and a quota error without losing the previous place', async () => {
  const stored = new Map([['beauty.home.places', '["Łódź"]']]);
  const getItem = vi
    .fn((key: string) => stored.get(key))
    .mockImplementationOnce(() => {
      throw new Error('Unavailable');
    });
  const setItem = vi
    .fn((key: string, value: string) => stored.set(key, value))
    .mockImplementationOnce(() => {
      throw new Error('Quota exceeded');
    });
  vi.stubGlobal('localStorage', { getItem, setItem });
  const empty = await savedPlaces();
  expect(empty).toEqual([]);
  await savePlaces(recentPlaces(empty, 'Kraków'));
  const previous = await savedPlaces();
  expect(previous).toEqual(['Łódź']);
  await savePlaces(recentPlaces(previous, 'Kraków'));
  expect(await savedPlaces()).toEqual(['Kraków', 'Łódź']);
});

it('does not infer a place from a district alone or evict either city for a missing selection', () => {
  expect(
    matchingPlaces([{ city: '00-001 / Wola', addressLine: 'Dzielnica: Wola' }], 'Wola'),
  ).toEqual([]);
  expect(recentPlaces(['Gdańsk', 'Sopot'], ' — 00-001 ')).toEqual(['Gdańsk', 'Sopot']);
});
