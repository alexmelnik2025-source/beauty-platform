import { expect, it, vi } from 'vitest';
import type { Location } from '../src/api';
import { SalonDraft, settingsForm, drinkPhotos, matchesSettings } from '../src/screens/SalonDraft';
vi.mock('react-native', () => ({ TextInput: 'input' }));

const tea = { id: 'tea', name: 'Tea', photoUrl: null };
const coffee = { id: 'coffee', name: 'Coffee', photoUrl: '/old' };
const salon = {
  version: 3,
  name: 'Studio',
  city: 'Łódź',
  description: null,
  drinkMenu: [coffee, tea],
  languages: ['pl', 'uk'],
  shippingPriceGrosze: 1250,
  freeShippingFromGrosze: null,
  shippingNote: null,
  shopFulfillment: ['shipping', 'pickup_at_salon'],
} as Location;
it('compares only submitted settings, including normalized text, unordered choices and ordered drinks', () => {
  expect(
    matchesSettings(salon, {
      name: 'Studio',
      description: '',
      languages: ['uk', 'pl'],
      drinkMenu: [{ id: 'coffee', name: 'Coffee' }, { name: 'Tea' }],
    }),
  ).toBe(true);
  expect(matchesSettings(salon, { drinkMenu: [tea, coffee] })).toBe(false);
  expect(matchesSettings(salon, { drinkMenu: [coffee, { id: 'other', name: 'Tea' }] })).toBe(false);
  expect(matchesSettings(salon, { city: 'Kraków' })).toBe(false);
});
it('requires all shipping fields and distinguishes zero from a removed threshold', () => {
  const changes = {
    shippingPriceGrosze: 1250,
    freeShippingFromGrosze: null,
    shippingNote: null,
    shopFulfillment: ['pickup_at_salon', 'shipping'],
  };
  expect(matchesSettings(salon, changes)).toBe(true);
  for (const edit of [
    { shippingPriceGrosze: 1251 },
    { freeShippingFromGrosze: 0 },
    { shippingNote: 'Courier' },
    { shopFulfillment: ['pickup_at_salon'] },
  ]) {
    expect(matchesSettings(salon, { ...changes, ...edit })).toBe(false);
  }
});
it('keeps unsent edits over a new version while accepting unrelated server changes', () => {
  const draft = new SalonDraft(settingsForm(salon));
  draft.change('city', 'Kraków');
  draft.change('onlineBookingEnabled', true);
  const next = draft.afterConflict({
    ...salon,
    version: 4,
    name: 'Updated',
    bookingTerms: 'Updated terms',
    onlineBookingEnabled: false,
  });
  expect(next.values.onlineBookingEnabled).toBe(false);
  expect(next.values.name).toBe('Updated');
  expect(next.edits).toEqual({ city: 'Kraków' });
});
it('maps pending photos by id after moving and removing drinks, including a new row and an explicit deletion', () => {
  const photo = { uri: 'file://new' };
  const menu = [
    { ...tea, key: tea.id, photo: null },
    { name: 'Water', key: 'new', photoUrl: null, photo },
    { ...coffee, key: coffee.id },
  ];
  const water = { id: 'water', name: 'Water', photoUrl: null };
  expect(drinkPhotos(menu, [coffee, water, tea])).toEqual(
    new Map([
      ['tea', null],
      ['water', photo],
    ]),
  );
  expect(drinkPhotos(menu.slice(1), [coffee, water])).toEqual(new Map([['water', photo]]));
  expect(drinkPhotos(menu, [coffee, water])).toBeNull();
  expect(drinkPhotos(menu, [coffee, { ...water, name: 'Milk' }, tea])).toBeNull();
});
