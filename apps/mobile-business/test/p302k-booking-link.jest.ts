import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import type { BusinessApi, StaffList } from '../src/api';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { MyLinkScreen } from '../src/screens/BookingLinkScreen';
import { NewSalonScreen } from '../src/screens/NewSalonScreen';
import { emptyNewSalon } from '../src/newSalon';
import * as ui from '../src/ui';
import { warsaw, prague } from './salonCountries';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2, scale: 1 }),
}));
let countryCode = '';
jest.mock('../src/formDrafts', () => ({
  useFormDraft: () => [{ ...emptyNewSalon(), country: countryCode }],
  useClearFormDraft: () => jest.fn(),
}));
jest.mock('../src/useSalonCountries', () => ({
  useSalonCountries: () => ({ countries: [warsaw, prague], options: [] }),
}));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
afterEach(() => {
  jest.restoreAllMocks();
});
const api = {} as BusinessApi;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'staff' as const,
  city: 'Warsaw',
  currency: 'PLN',
  orgName: 'Studio',
  locationName: 'Studio',
};
const staff = { id: 'one', displayName: 'Anna', active: true } as StaffList[number];

it.each(LOCALES)('distinguishes a missing link from disabled booking in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const state = jest.spyOn(React, 'useState');
  function page(onlineBookingEnabled: boolean) {
    state.mockReturnValueOnce([
      { onlineBookingEnabled, slug: '  ', defaultLocale: locale },
      jest.fn(),
    ]);
    return render(createElement(MyLinkScreen, { api, salon, t, staff, onBack: jest.fn() }));
  }
  expect(page(false)).toContain(t.mySpace.off);
  const html = page(true);
  expect(html).not.toContain(t.mySpace.off);
  expect(html).toContain(fill(t.salon.missing, { list: t.bookingLink.title }));
  expect(html).not.toContain('my-qr');
});

function form(country = '') {
  countryCode = country;
  const t = DICTIONARIES.en;
  const buttons = jest.spyOn(ui, 'Pressable');
  render(
    createElement(NewSalonScreen, {
      api,
      t,
      locale: 'en',
      organization: null,
      onOrganizationCreated: jest.fn(),
      onCreated: jest.fn(),
      onBack: jest.fn(),
    }),
  );
  return (label: string) =>
    buttons.mock.calls.find(
      ([p]) => p.accessibilityLabel === `${t.salon.choiceChange}: ${label}`,
    )![0];
}
it('does not offer a time zone selection that is lost before a country is chosen', () => {
  const choice = form();
  expect(choice(DICTIONARIES.en.salonCountry.location).disabled).toBeFalsy();
  expect(choice(DICTIONARIES.en.salonCountry.zone).disabled).toBe(true);
  jest.restoreAllMocks();
  expect(form('PL')(DICTIONARIES.en.salonCountry.zone).disabled).toBe(false);
});

it('exposes an unavailable country error to native screen readers on the affected button', () => {
  const country = form('DE')(DICTIONARIES.en.salonCountry.location);
  expect(country).toHaveProperty('aria-invalid', true);
  expect(country.accessibilityHint).toBe(DICTIONARIES.en.salonCountry.invalid);
});
