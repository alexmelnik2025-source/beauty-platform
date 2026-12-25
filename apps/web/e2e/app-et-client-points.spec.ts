import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

test('the points hint appears once in My bonuses and only on past visits at participating salons', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  const visits = ['Studio A', 'Studio B'].map((name, i) => ({
    id: String(i),
    salon: {
      id: 'salon-' + i,
      name,
      slug: 'studio-' + i,
      addressLine: 'Prosta 1',
      city: 'Warszawa',
    },
    service: { id: 'cut', name: 'Strzyżenie', priceGrosze: 7000, durationMinutes: 30 },
    staff: { id: 'ola', displayName: 'Ola', specialties: [] },
    status: 'completed',
    start: '2024-01-02T09:00:00Z',
    end: '2024-01-02T09:30:00Z',
    date: '2024-01-02',
    time: '10:00',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    coupons: [],
  }));
  const upcoming = {
    ...visits[0]!,
    id: 'upcoming',
    status: 'confirmed',
    start: '2030-01-02T09:00:00Z',
    end: '2030-01-02T09:30:00Z',
    date: '2030-01-02',
  };
  try {
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'e2e-client'));
    const replies: Record<string, unknown> = {
      '/client/me': { email: 'client@example.test', locale: 'pl' },
      '/client/me/summary': { completed: 0, spent: [] },
      '/client/waitlist': { items: [] },
      '/client/loyalty': { items: [] },
      '/client/appointments?scope=past': { items: visits },
      '/client/appointments?scope=upcoming': { items: [upcoming] },
    };
    for (const [i, visit] of [...visits, upcoming].entries()) {
      replies['/client/appointments/' + visit.id] = visit;
      replies['/client/appointments/' + visit.id + '/photos'] = { items: [] };
      replies['/client/appointments/' + visit.id + '/products'] = {
        reservations: [],
        available: [],
      };
      if (visit !== upcoming)
        replies['/public/locations/' + visit.salon.slug] = { loyaltyEnabled: i === 0 };
    }
    for (const [path, json] of Object.entries(replies)) {
      await page.route('**/v1' + path, (route) => route.fulfill({ json }));
    }
    await page.goto(app.url);
    const hint = page.getByRole('tabpanel').getByText(pl.bonuses.appOnly, { exact: true });
    await page.getByRole('tab', { name: pl.visits.profile, exact: true }).click();
    await page.getByRole('tab', { name: pl.bonuses.tab }).click();
    await expect(page.getByText(pl.bonuses.empty)).toBeVisible();
    await expect(hint).toBeVisible();
    await page.getByRole('tab', { name: pl.appTitle, exact: true }).click();
    await page.getByRole('tab', { name: pl.visits.upcoming }).click();
    // An upcoming visit has the bonuses in its payment card and no reminder of the rules.
    await page.getByRole('button', { name: '10:00 Strzyżenie, Studio A' }).click();
    await expect(page.getByTestId('visit-payment')).toBeVisible();
    await expect(hint).toHaveCount(0);
    await page.getByRole('button', { name: pl.visit.back }).click();
    await page.getByRole('tab', { name: visitCopy.pl.pastTab, exact: true }).click();
    for (const [i, visit] of visits.entries()) {
      const loaded = page.waitForResponse('**/v1/public/locations/' + visit.salon.slug);
      await page.getByRole('button', { name: '10:00 Strzyżenie, ' + visit.salon.name }).click();
      await loaded;
      await expect(hint).toHaveCount(i === 0 ? 1 : 0);
      await page.getByRole('button', { name: pl.visit.back }).click();
    }
  } finally {
    app.server.close();
  }
});
