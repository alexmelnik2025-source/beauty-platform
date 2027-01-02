import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

test('Wizyty shows the listed visit before details arrive and shares fresh lists', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  const visit = {
    id: 'ey',
    date: '2099-01-01',
    time: '10:00',
    start: '2099-01-01T09:00:00Z',
    end: '2099-01-01T10:00:00Z',
    status: 'confirmed',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    coupons: [],
    discountGrosze: 0,
    service: { name: 'Strzyżenie', priceGrosze: 6000, durationMinutes: 60 },
    staff: { displayName: 'Ola' },
    salon: { slug: 'studio', name: 'Studio', addressLine: '', city: 'Warszawa' },
  };
  const reads: string[] = [];
  let release!: () => void;
  const details = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ey'));
    await page.route('**/v1/client/**', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname.slice('/v1/client/'.length);
      if (path === 'me')
        return route.fulfill({ json: { id: 'ey', email: 'ey@example.test', locale: 'pl' } });
      if (path === 'me/summary')
        return route.fulfill({ json: { completed: 0, salons: 0, spent: [], firstVisitAt: null } });
      if (path === 'appointments/ey/products')
        return route.fulfill({ json: { reservations: [], available: [] } });
      if (path === 'appointments/ey') {
        await details;
        return route.fulfill({ json: visit });
      }
      if (path === 'appointments') reads.push(url.searchParams.get('scope')!);
      return route.fulfill({
        json: {
          items:
            path === 'appointments' && url.searchParams.get('scope') === 'upcoming' ? [visit] : [],
        },
      });
    });
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    const row = page.getByRole('button', { name: '10:00 Strzyżenie, Studio' });
    await Promise.all([page.waitForRequest('**/v1/client/appointments/ey'), row.click()]);
    await expect(page.getByText('Strzyżenie · Ola · 60 min', { exact: true })).toBeVisible();
    await expect(
      page
        .getByRole('tabpanel', { name: pl.appTitle, exact: true })
        .getByText(visit.salon.name, { exact: true }),
    ).toBeVisible();
    release();
    await page.getByRole('button', { name: pl.visit.back, exact: true }).click();
    await page.getByRole('tab', { name: 'Minione' }).click();
    await expect(page.getByText(pl.visits.emptyPast)).toBeVisible();
    await page.getByRole('tab', { name: pl.visits.upcoming }).click();
    await expect(row).toBeVisible();
    expect(reads.sort()).toEqual(['past', 'upcoming']);
  } finally {
    release();
    app.server.close();
  }
});
