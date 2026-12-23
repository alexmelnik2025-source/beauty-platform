import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

for (const width of [320, 390]) {
  test('Lost favorite and waitlist responses at 130% on ' + width, async ({ page }) => {
    const app = await serveApp('mobile-client');
    try {
      await page.setViewportSize({ width, height: 820 });
      const service = {
        id: '00000000-0000-4000-8000-000000000001',
        name: 'Classic',
        durationMinutes: 30,
        priceGrosze: 7000,
        priceFromGrosze: 7000,
        priceToGrosze: 7000,
      };
      const salon = {
        slug: 'studio',
        name: 'Studio Nova',
        addressLine: 'Prosta 1',
        city: 'Warszawa',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        openingHours: [],
        photos: [],
        categories: [],
        languages: [],
        services: [service],
        staff: [
          {
            id: 'ola',
            displayName: 'Ola',
            serviceIds: [service.id],
            prices: [],
            languages: [],
            specialties: [],
          },
        ],
      };
      let writes = 0;
      const entries: object[] = [];
      const reply = (url: string, json: unknown) =>
        page.route('**/v1/' + url, (r) => r.fulfill({ json }));
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ee'));
      await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
      await reply('client/me', { email: 'anna@example.org', locale: 'pl' });
      await reply('client/appointments?*', { items: [] });
      await reply('public/locations?*', { items: [salon], openNowCount: 0 });
      await reply('public/locations/studio', salon);
      await reply('public/locations/studio/availability?*', { slots: [] });
      await page.route('**/v1/client/favorites', (r) =>
        r.fulfill({ json: { items: writes ? [salon] : [] } }),
      );
      await page.route('**/v1/client/favorites/studio', (r) => {
        writes++;
        return r.abort('connectionreset');
      });
      await reply('client/waitlist', { items: entries });
      await page.route('**/v1/client/waitlist/locations/studio', (r) => {
        entries.push({ salon, staffId: null, status: 'waiting', ...r.request().postDataJSON() });
        return r.abort('connectionreset');
      });
      await page.goto(app.url);
      const heart = (saved: boolean) =>
        page.getByRole('button', { name: saved ? t.favorites.remove : t.favorites.add });
      await enlargeText(page.getByRole('heading', { name: t.discovery.recommended }), width);
      await heart(false).click();
      await expect(heart(true)).toBeEnabled();
      expect(writes).toBe(1);

      await page.goto(app.url + '/pl/b/studio?service=' + service.id);
      await page.getByRole('button', { name: t.waitlist.open }).click();
      const panel = page.getByRole('region', { name: t.waitlist.title });
      await enlargeText(panel.getByRole('heading'), width);
      await panel.getByRole('textbox', { name: t.book.name }).fill('Anna');
      const day = panel
        .getByRole('button', { name: new RegExp('^' + t.waitlist.wait + ':') })
        .first();
      await day.click();
      await expect(panel.getByRole('alert')).toHaveText(t.error.network);
      await panel.getByRole('button', { name: t.retry }).click();
      await expect(day).toHaveAttribute('aria-pressed', 'true');
      expect(entries).toHaveLength(1);
    } finally {
      app.server.close();
    }
  });
}
