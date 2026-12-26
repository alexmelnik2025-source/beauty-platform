import { expect, it, jest } from '@jest/globals';
import { matchingPlaces, placesFor, recentPlaces } from '../src/screens/home/homePlaces';
import { homePosition } from '../src/screens/home/homePosition';
import { clientLocation } from '../src/clientLocation';
import * as store from 'expo-secure-store';

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
jest.mock('../src/clientLocation', () => ({ clientLocation: jest.fn() }));

it('asks once across concurrent renders and remembers denial before locating', async () => {
  jest.mocked(store.getItemAsync).mockResolvedValue(null);
  jest.mocked(store.setItemAsync).mockResolvedValue(undefined);
  jest.mocked(clientLocation).mockResolvedValue(null);
  await expect(Promise.all([homePosition(), homePosition()])).resolves.toEqual([null, null]);
  expect(store.setItemAsync).toHaveBeenCalledWith('beauty.home.locationAsked', '1');
  expect(clientLocation).toHaveBeenCalledTimes(1);
  expect(clientLocation).toHaveBeenCalledWith(true);
  await homePosition();
  expect(clientLocation).toHaveBeenLastCalledWith(false);
});

it('matches cities and districts without Polish marks and ignores street names', () => {
  const salons = [
    { city: 'Warszawa', addressLine: 'Łopuszańska 57, Włochy' },
    { city: 'Warszawa, Włochy', addressLine: 'Długa 2' },
    { city: 'Kraków', addressLine: 'Włochy 5' },
  ];
  expect(matchingPlaces(salons, 'wlochy')).toEqual(['Warszawa, Włochy']);
  expect(matchingPlaces(salons, 'krakow')).toEqual(['Kraków']);
  expect(matchingPlaces(salons, 'dluga')).toEqual([]);
  expect(placesFor({ city: 'Warszawa', addressLine: 'Grójecka 23 (Ochota)' })).toEqual([
    'Warszawa',
    'Warszawa, Ochota',
  ]);
});
it('keeps only the two latest distinct choices', () => {
  expect(recentPlaces(['Warszawa', 'Kraków'], 'Kraków')).toEqual(['Kraków', 'Warszawa']);
  expect(recentPlaces(['Warszawa', 'Kraków'], 'Łódź')).toEqual(['Łódź', 'Warszawa']);
});

it('does not offer the country or a street as a district in a full postal address', () => {
  const salons = [
    { city: 'Warszawa', addressLine: 'Aleje Jerozolimskie, 12, Śródmieście, Polska' },
    { city: 'Warszawa', addressLine: 'Prosta 2, Wola, Poland' },
  ];
  expect(matchingPlaces(salons, 'warszawa')).toEqual([
    'Warszawa',
    'Warszawa, Śródmieście',
    'Warszawa, Wola',
  ]);
});

it('keeps a parenthesized district when the city field has trailing whitespace', () => {
  expect(
    matchingPlaces([{ city: 'Kraków (Podgórze) ', addressLine: 'Rynek 2' }], 'podgorze'),
  ).toEqual(['Kraków, Podgórze']);
});
