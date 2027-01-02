import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import { BusinessApi } from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import { DICTIONARIES } from '../src/i18n';
import { lookWords } from '../src/locales/lookWords';
import { BASE, BRAND_COLORS, contrast, edgeOf, withBrand } from '../src/palette';
import { BrandColorScreen } from '../src/screens/BrandColorScreen';
import { BusinessMenu } from '../src/screens/BusinessMenu';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const t = DICTIONARIES.pl;
const w = lookWords.pl;
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const salon = {
  orgId: 'org',
  locationId: 'loc',
  city: 'Warszawa',
  orgName: 'Studio',
  locationName: 'Studio DR',
  currency: 'PLN',
};
afterEach(() => {
  jest.restoreAllMocks();
});

function menu(role: 'owner' | 'manager' | 'staff', grants = {}, hasProfile = false) {
  return render(
    createElement(BusinessMenu, {
      api,
      t,
      locale: 'pl',
      salon: { ...salon, role },
      salonName: 'Studio DR',
      access: businessMenuAccess(role, grants),
      hasProfile,
      canChangeSalon: false,
      unread: 0,
      onLocale: jest.fn(),
      open: jest.fn(),
      onSignOut: jest.fn(),
    }),
  );
}

it('offers the salon’s colour to the owner only and the look to everyone', () => {
  const everything = { manageSettings: true, manageServices: true, manageTeam: true };
  const brand = `aria-label="${w.brand}"`;
  const look = `aria-label="${w.look}"`;
  expect(menu('owner')).toContain(brand);
  for (const html of [
    menu('manager'),
    menu('manager', everything),
    menu('staff'),
    menu('staff', everything),
    menu('staff', null!, true),
  ]) {
    expect(html).not.toContain(brand);
    expect(html.split(look)).toHaveLength(2);
  }
  expect(menu('owner').split(look)).toHaveLength(2);
  expect(businessMenuAccess('manager', { ...everything }).brand).toBe(false);
});

const rgb = (hex: string) =>
  'rgba(' + [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(',') + ',1.00)';

it.each(BRAND_COLORS)('shows %s on a light and on a dark page of the salon', (color) => {
  const location = { version: 3, brandColor: color === '#111111' ? null : color };
  jest.spyOn(React, 'useState').mockReturnValueOnce([location, jest.fn()]);
  const html = render(
    createElement(BrandColorScreen, {
      api,
      t,
      locale: 'pl',
      salon: { ...salon, role: 'owner' },
      onBack: jest.fn(),
    }),
  );
  const part = (from: string, to: string) => html.slice(html.indexOf(from), html.indexOf(to));
  const light = part('brand-preview-Classic', 'brand-preview-Midnight');
  const dark = part('brand-preview-Midnight', 'role="radiogroup"');
  expect(light).toContain(`background-color:${rgb(color)}`);
  const accent = color === '#111111' ? '#f4f4f2' : withBrand(BASE.Midnight, color).accent;
  expect(dark).toContain(`background-color:${rgb(accent)}`);
  expect(contrast(accent, BASE.Midnight.card)).toBeGreaterThanOrEqual(4.5);
  const edge = edgeOf(color, false);
  if (edge) expect(light).toContain(rgb(edge));
  // The salon's own name, no picture of a real page.
  expect(light).toContain('Studio DR');
  expect(html).not.toContain('<img');
  // One colour is chosen, and there is nothing to save yet.
  expect(html.split('role="radio"').length - 1).toBe(BRAND_COLORS.length);
  expect(html.split('aria-checked="true"')).toHaveLength(2);
  const save = html.split('<').find((tag) => tag.includes(`aria-label="${t.salon.save}"`));
  expect(save).toContain('aria-disabled="true"');
});
