import { expect, it, vi } from 'vitest';
import type { Location } from '../src/api';
import { toggleLanguage } from '../src/profile';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';

vi.mock('react-native', () => ({ TextInput: 'input' }));

const tea = { id: 'tea', name: 'Tea', photoUrl: '/tea' };
const salon = { city: 'Łódź', languages: ['en', 'pl'], drinkMenu: [tea] } as Location;

it('accepts a newer menu after the owner undoes a rename and saves another field', () => {
  const draft = new SalonDraft(settingsForm(salon));
  for (const name of ['Green tea', 'Tea']) {
    draft.change(
      'drinkMenu',
      draft.values.drinkMenu.map((row) => ({ ...row, name })),
    );
  }
  draft.change('city', 'Kraków');
  const fresh = { ...salon, drinkMenu: [{ ...tea, name: 'Black tea' }] };
  const next = draft.afterConflict(fresh);
  expect(next.values.drinkMenu).toEqual(settingsForm(fresh).drinkMenu);
  expect(next.edits).toEqual({ city: 'Kraków' });
});

it('does not restore stale languages after toggling the same checkbox twice', () => {
  const draft = new SalonDraft(settingsForm(salon));
  draft.change('languages', toggleLanguage(draft.values.languages, 'en'));
  expect(draft.dirty).toBe(true);
  draft.change('languages', toggleLanguage(draft.values.languages, 'en'));
  const next = draft.afterConflict({ ...salon, languages: ['pl', 'uk'] });
  expect(next.values.languages).toEqual(['pl', 'uk']);
  expect(draft.dirty).toBe(false);
});

it('keeps drink order and pending photo changes significant', () => {
  const saved = settingsForm({ ...salon, drinkMenu: [tea, { ...tea, id: 'other' }] });
  const draft = new SalonDraft(saved);
  draft.change('drinkMenu', [...saved.drinkMenu].reverse());
  expect(draft.dirty).toBe(true);
  for (const photo of [null, { uri: 'file://new' }]) {
    draft.change(
      'drinkMenu',
      saved.drinkMenu.map((row) => ({ ...row, photo })),
    );
    expect(draft.dirty).toBe(true);
  }
});
