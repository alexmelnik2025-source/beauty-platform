import { expectAuditTextFits } from './audit-business';
import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';
import { bonusesTab, closeWallet, openClientTab } from './client-tabs';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test.describe(`PR2 · ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, locale: 'pl-PL', isMobile: true });
    test('profile tiles, inline settings and logout at 130%', async ({ page }) => {
      const person = {
        id: 'pr2',
        email: 'client@salon.test',
        locale: 'pl',
        receiveVisitSummary: true,
      };
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'pr2'));
      await page.route('**/v1/**', (route) => {
        const request = route.request();
        switch (new URL(request.url()).pathname) {
          case '/v1/client/me':
            if (request.method() === 'PATCH') {
              expect(request.postDataJSON()).toEqual({ receiveVisitSummary: false });
              person.receiveVisitSummary = false;
            }
            return route.fulfill({ json: person });
          case '/v1/client/me/contact':
            return route.fulfill({ json: { name: 'Aleksandr Melnik' } });
          case '/v1/client/export':
            return route.fulfill({
              json: { exportedAt: '2026-12-19T12:00:00Z', person, salons: [] },
            });
          default:
            return route.fulfill({ json: { items: [], total: 0 } });
        }
      });
      await page.goto(app.url);
      await openClientTab(page, 'profile');
      const panel = page.getByRole('tabpanel');
      const button = (name: string) => panel.getByRole('button', { name, exact: true });
      const text = (name: string) => panel.getByText(name, { exact: true });
      await enlargeText(text('Aleksandr Melnik'), width);
      for (const label of [
        'AM',
        'Aleksandr Melnik',
        person.email,
        'bonusy i karty podarunkowe',
        'salony i produkty',
        'Ustawienia',
        'Polski',
        'Zgody',
      ])
        await expectAuditTextFits(text(label));
      const bonuses = panel.getByRole('tab', { name: 'Portfel' });
      const favorites = panel.getByRole('tab', { name: 'Ulubione' });
      const left = await bonuses.boundingBox();
      const right = await favorites.boundingBox();
      expect(left!.y).toBe(right!.y);
      expect(left!.x + left!.width).toBeLessThan(right!.x);
      const toggle = panel.getByRole('switch', { name: 'Podsumowanie wizyty e-mailem' });
      await expect(toggle).toBeChecked();
      await toggle.click();
      await expect.poll(() => person.receiveVisitSummary).toBe(false);
      await expect(toggle).not.toBeChecked();
      await button('Język').click();
      await expect(button('UA · Українська')).toBeVisible();
      await button('Język').click();
      const download = page.waitForEvent('download');
      await button('Pobierz moje dane').click();
      expect((await download).suggestedFilename()).toBe('my-data-2026-12-19.json');
      await expect(text(pl.visits.downloadDataHint)).toHaveCount(0);
      await button(pl.discovery.settings).click();
      await expect(text(pl.visits.downloadDataHint)).toBeVisible();
      await bonuses.click();
      await expect(bonusesTab(page, 'pl')).toHaveAttribute('aria-selected', 'true');
      await closeWallet(page, 'pl');
      await favorites.click();
      await expect(favorites).toHaveAttribute('aria-selected', 'true');
      await button('Wyloguj się').click();
      await expect(panel.getByText(pl.discovery.emailCode)).toBeVisible();
    });
  });
}
