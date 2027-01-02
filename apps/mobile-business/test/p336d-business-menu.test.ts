import { lookWords } from '../src/locales/lookWords';
import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { businessMenuAccess, businessMenuSections } from '../src/businessMenu';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { BusinessMenu } from '../src/screens/BusinessMenu';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(LOCALES)(
  'keeps the right headings and full button names at 320px and 200%% (%s)',
  (locale) => {
    const t = DICTIONARIES[locale];
    function render(
      role: 'staff' | 'owner' | 'manager',
      permissions: Parameters<typeof businessMenuAccess>[1],
    ) {
      const access = businessMenuAccess(role, permissions);
      const html = renderToStaticMarkup(
        createElement(BusinessMenu, {
          api: new BusinessApi('', { get: vi.fn(), set: vi.fn() }),
          salon: {
            orgId: 'org',
            locationId: 'loc',
            role,
            currency: 'PLN',
            city: 'Łódź',
            orgName: 'Studio',
            locationName: 'Studio',
          },
          t,
          locale,
          access,
          hasProfile: false,
          salonName: 'Studio',
          canChangeSalon: false,
          unread: 0,
          onLocale: vi.fn(),
          open: vi.fn(),
          onSignOut: vi.fn(),
        }),
      ).replaceAll('&amp;', '&');
      const rows = businessMenuSections(t, access, false, lookWords[locale]).flat();
      for (const { label } of rows) {
        expect(html.split(`aria-label="${label}"`)).toHaveLength(2);
        expect(html).toContain(`>${label}</`);
      }
      expect(html).not.toContain('line-clamp');
      return html;
    }
    const basic = render('staff', null);
    expect(basic).not.toContain(`>${t.mySpace.work}</`);
    expect(basic).not.toContain(`>${t.mySpace.salon}</`);
    expect(basic).toContain(`>${t.mySpace.clients}</`);
    expect(basic).toContain(`aria-label="${t.reviews.open}"`);
    const reports = render('staff', { viewOwnEarnings: true });
    expect(reports).toContain(`>${t.mySpace.work}</`);
    expect(reports).toContain(`aria-label="${t.reports.open}"`);
    expect(reports).not.toContain(`aria-label="${t.analysis.open}"`);
    expect(reports).not.toContain(`>${t.mySpace.salon}</`);
    for (const role of ['owner', 'manager'] as const) {
      const html = render(role, { manageShop: false, manageTeam: false });
      expect(html).toContain(`aria-label="${t.businessMenu.orders.title}"`);
      expect(html).toContain(`aria-label="${t.businessMenu.teamAndHours}"`);
      expect(html.includes(`aria-label="${t.history.open}"`)).toBe(role === 'owner');
    }
  },
);
