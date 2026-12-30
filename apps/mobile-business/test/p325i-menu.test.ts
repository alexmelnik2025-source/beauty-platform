import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi, type Locale } from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import { DICTIONARIES, LOCALES, fill } from '../src/i18n';
import { BusinessMenu } from '../src/screens/BusinessMenu';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function menu(locale: Locale, hasProfile: boolean, waiting: number) {
  return renderToStaticMarkup(
    createElement(BusinessMenu, {
      t: DICTIONARIES[locale],
      locale,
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
      personName: 'Aleksandra Kowalska-Nowak',
      access: businessMenuAccess('staff', { manageServices: true }),
      hasProfile,
      canChangeSalon: false,
      waiting,
      unread: 101,
      open: vi.fn(),
      onSignOut: vi.fn(),
    }),
  );
}

it.each(LOCALES)('keeps only available staff destinations and announces counts in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const html = menu(locale, false, 22);
  for (const label of [t.services.open, t.reviews.open, t.vouchers.open])
    expect(html).toContain(`aria-label="${label}"`);
  for (const label of [
    t.mySpace.myWaitlist,
    t.analysis.open,
    t.navigation.settings,
    t.businessMenu.teamAndHours,
    t.profile.open,
    t.changeSalon,
  ])
    expect(html).not.toContain(`aria-label="${label}"`);
  expect(html).not.toContain(`>${t.mySpace.work}</`);
  const profile = menu(locale, true, 22);
  expect(profile).toContain(
    `aria-label="${fill(t.mySpace.waitingCount, { label: t.mySpace.myWaitlist, count: '22' })}"`,
  );
  expect(profile).toContain(`aria-label="${t.notifications.open} (99+)"`);
  expect(profile).toContain('Aleksandra Kowalska-Nowak');
});

it.each([-1, 1.5, Infinity, 0])('omits invalid or empty waiting counts (%s)', (waiting) => {
  expect(menu('pl', true, waiting)).toContain(`aria-label="${DICTIONARIES.pl.mySpace.myWaitlist}"`);
});
