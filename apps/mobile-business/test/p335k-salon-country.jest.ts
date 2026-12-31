import { expect, it, jest } from '@jest/globals';
import type { Location } from '../src/api';
import { SalonDraft } from '../src/screens/SalonDraft';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

it('tracks country and currency edits against the normalized salon even after reopening', () => {
  const location = { city: 'Warszawa', currency: 'PLN' } as Location;
  const draft = SalonDraft.restore(location, null);
  draft.change('city', 'Łódź');
  expect(draft.countryOrCurrencyChanged).toBe(false);

  draft.change('country', 'PL');
  expect(draft.countryOrCurrencyChanged).toBe(true);
  const reopened = SalonDraft.restore(location, draft.storedEdits);
  expect(reopened.countryOrCurrencyChanged).toBe(true);
  reopened.change('country', '');
  expect(reopened.countryOrCurrencyChanged).toBe(false);
  reopened.change('currency', 'EUR');
  expect(reopened.countryOrCurrencyChanged).toBe(true);
  reopened.change('currency', 'PLN');
  expect(reopened.countryOrCurrencyChanged).toBe(false);
});
