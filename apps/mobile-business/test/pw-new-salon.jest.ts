import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { NewSalonScreen } from '../src/screens/NewSalonScreen';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(LOCALES)('keeps the four hints collapsed and all choices visible in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const html = renderToStaticMarkup(
    createElement(NewSalonScreen, {
      api: new BusinessApi('', { get: async () => null, set: async () => {} }),
      t,
      locale,
      organization: null,
      onOrganizationCreated: jest.fn(),
      onCreated: jest.fn(),
      onBack: jest.fn(),
    }),
  );
  expect(html.match(/aria-expanded="false"/g)).toHaveLength(4);
  for (const field of ['orgName', 'locationName']) {
    const id = `new-salon-${field}-hint`;
    expect(html).toContain(`aria-describedby="${id}"`);
    expect(html).toMatch(new RegExp(`<div(?=[^>]*id="${id}")(?=[^>]*aria-hidden="true")[^>]*>`));
  }
  for (const hint of [t.salon.timeZoneHint, t.salonCountry.hint]) {
    expect(html).not.toContain(hint);
  }
  for (const label of [t.salonCountry.zone, t.salonCountry.location, t.salonCountry.company]) {
    expect(html).toContain(`aria-label="${t.salon.choiceChange}: ${label}"`);
    expect(html).toContain(`aria-label="${label}: `);
  }
});
