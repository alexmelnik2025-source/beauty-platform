import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import { pl } from '../src/locales/pl';
import { BusinessMenu } from '../src/screens/BusinessMenu';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function menu(unread: number) {
  return renderToStaticMarkup(
    createElement(BusinessMenu, {
      t: pl,
      locale: 'pl',
      onLocale: vi.fn(),
      api: new BusinessApi('', { get: async () => null, set: async () => {} }),
      salon: {
        orgId: 'org',
        locationId: 'loc',
        role: 'staff',
        currency: 'PLN',
        city: 'Łódź',
        orgName: 'Studio',
        locationName: 'Studio',
      },
      salonName: 'Studio',
      access: businessMenuAccess('staff'),
      hasProfile: false,
      canChangeSalon: false,
      unread,
      open: vi.fn(),
      onSignOut: vi.fn(),
    }),
  );
}

it.each([-1, 1.5, 0])(
  'omits invalid or zero unread counts from the bell and its label (%s)',
  (count) => {
    const html = menu(count);
    expect(html).toContain(`aria-label="${pl.notifications.open}"`);
    expect(html).not.toContain(`>${count}</`);
  },
);

it.each([
  [1, '1'],
  [99, '99'],
  [100, '99+'],
] as const)('shows and announces the same badge for %i unread notifications', (count, badge) => {
  const html = menu(count);
  expect(html).toContain(`aria-label="${pl.notifications.open} (${badge})"`);
  expect(html).toContain(`>${badge}</`);
});
