import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { closeWallet, openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 800 }, isMobile: true });
test('profile keeps the saved switch and reuses recent lists on quick tab changes', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  try {
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ff'));
    const person = { id: 'ff', email: 'ff@example.test', locale: 'pl', receiveVisitSummary: true };
    const reads: string[] = [];
    let writes = 0;
    await page.route('**/v1/**', (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/v1/client/me') {
        if (request.method() === 'PATCH') {
          writes++;
          person.receiveVisitSummary = request.postDataJSON().receiveVisitSummary;
        } else reads.push(path);
        return route.fulfill({ json: person });
      }
      if (['/v1/client/favorites', '/v1/client/loyalty'].includes(path)) reads.push(path);
      return route.fulfill({ json: { items: [], total: 0 } });
    });
    await page.goto(app.url);
    await openClientTab(page, 'profile');
    const toggle = page.getByRole('switch', { name: 'Podsumowanie wizyty e-mailem' });
    await expect(toggle).toBeEnabled();
    await expect(toggle).toBeChecked();
    reads.length = 0;
    await toggle.click();
    await expect(toggle).toBeEnabled();
    for (const tab of [pl.favorites, pl.bonuses, pl.favorites]) {
      await page.getByRole('tab', { name: tab.tab }).click();
      await expect(page.getByText(tab.empty, { exact: true })).toBeVisible();
      if (tab === pl.bonuses) await closeWallet(page, 'pl');
    }
    await expect(toggle).not.toBeChecked();
    expect(writes).toBe(1);
    expect(reads).toEqual(['/v1/client/favorites', '/v1/client/loyalty']);
  } finally {
    app.server.close();
  }
});
