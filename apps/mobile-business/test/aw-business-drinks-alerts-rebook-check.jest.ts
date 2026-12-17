import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { OfflineError } from '../src/network';
import { DrinkMenuEditor } from '../src/screens/DrinkMenuEditor';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';
import { offerError } from '../src/screens/RebookOfferSection';
import { alertSettingsWords } from '../src/screens/staffAlertSettingsWords';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('expo-image-picker', () => ({}));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
it.each(LOCALES)('%s keeps drink errors attached to their own rows after reordering', (locale) => {
  const t = DICTIONARIES[locale];
  const draft = new SalonDraft(settingsForm({ name: 'Studio' } as Location));
  draft.change('drinkMenu', [
    { key: 'tea', name: 'Tea', photoUrl: null },
    { key: 'new-1', name: '  ', photoUrl: null },
  ]);
  const markup = () =>
    render(
      createElement(DrinkMenuEditor, {
        draft,
        t,
        api,
        busy: false,
        validate: true,
        errors: { tea: t.salon.drinkPhotoFormat },
      }),
    );
  for (const key of ['tea', 'new-1']) {
    const html = markup();
    const input = html
      .split('<')
      .find((tag) => tag.includes('aria-label="' + t.salon.drinkName + ' 1"'));
    expect(input).toContain('aria-describedby="drink-error-' + key + '"');
    expect(html).toContain('! ' + t.salon.drinkNameError);
    expect(html).toContain('! ' + t.salon.drinkPhotoFormat);
    draft.change('drinkMenu', [...draft.values.drinkMenu].reverse());
  }
});
it.each(LOCALES)('%s explains offline sending and names the matching alert action', (locale) => {
  const t = DICTIONARIES[locale];
  expect(offerError(new OfflineError(), t)).toBe(t.error.network);
  expect(alertSettingsWords[locale].noShowRebookOffer).toContain(t.visit.rebookOffer.send);
});
