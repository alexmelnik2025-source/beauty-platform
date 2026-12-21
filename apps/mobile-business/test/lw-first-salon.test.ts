import { warsaw } from './salonCountries';
import { expect, it, vi } from 'vitest';
import { emptyNewSalon } from '../src/newSalon';
import { hasUnsavedSalonFields } from '../src/screens/NewSalonScreen';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';
import type { Location } from '../src/api';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/screens/SalonScreen', () => ({ ChoiceList: () => null }));

it('only prompts for fields that can still be discarded after creating the company', () => {
  const initial = emptyNewSalon(warsaw);
  const company = { id: 'org', name: 'Firma' };
  const draft = { ...initial, orgName: company.name };
  expect(hasUnsavedSalonFields(draft, initial, null)).toBe(true);
  expect(hasUnsavedSalonFields(draft, initial, company)).toBe(false);
  expect(hasUnsavedSalonFields({ ...draft, city: 'Łódź' }, initial, company)).toBe(true);
});

it('keeps unsaved address edits when the server normalizes a previously submitted draft', () => {
  const location = {
    city: 'Łódź',
    addressLine: 'Rynek 2',
    latitude: null,
    longitude: null,
  } as Location;
  const draft = new SalonDraft(settingsForm(location));
  draft.change('city', ' Warszawa ');
  const submitted = draft.values;
  draft.change('addressLine', 'Rynek 4');
  const saved = draft.afterSave(submitted, { ...location, city: 'Warszawa' });
  expect(saved.values.city).toBe('Warszawa');
  expect(saved.edits).toEqual({ addressLine: 'Rynek 4' });
});
