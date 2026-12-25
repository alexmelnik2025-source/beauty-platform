import { openImport } from './product-import';
import { expect, test, type Route } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    const t = DICTIONARIES[locale];

    test('waitlist submenu recovers from an incomplete response and announces the selected client', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      const date = '2026-12-05';
      await page.clock.setFixedTime(new Date(date + 'T09:30:00Z'));
      const path = '**' + auditBase + '/waitlist?*';
      await page.route(path, (route) => route.fulfill({ json: {} }));
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await page.getByRole('button', { name: t.waitlist.title, exact: true }).click();
      await scaleAuditText(page, page.getByRole('heading', { name: t.waitlist.title, level: 1 }));
      const list = page.getByLabel(t.waitlist.title, { exact: true });
      const retry = list.getByRole('button', { name: t.day.refresh + ': ' + t.waitlist.title });
      await expect(list.getByRole('status')).toHaveText(t.error.generic);
      const requests: Route[] = [];
      await page.route(path, (route) => {
        requests.push(route);
      });
      await retry.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect.poll(() => requests.length).toBe(1);
      const name = 'Aleksandra Kowalska Nowak '.repeat(5).trim();
      await requests[0]!.fulfill({
        json: {
          items: [
            {
              id: 'client',
              name,
              date,
              serviceName: 'Strzyżenie z konsultacją i modelowaniem',
              createdAt: date + 'T08:30:00Z',
              status: 'waiting',
            },
          ],
        },
      });
      const remove = list.getByRole('button', { name: t.waitlist.remove + ': ' + name });
      await expectAuditTextFits(remove);
      await remove.click();
      const confirmation = list.getByRole('status');
      await expect(confirmation).toHaveText(fill(t.waitlist.removeAsk, { name }));
      await expectAuditTextFits(confirmation);
      await page.route('**' + auditBase + '/waitlist/client/remove', (route) =>
        route.fulfill({ json: { status: 'cancelled' } }),
      );
      await list.getByRole('button', { name: t.waitlist.removeYes, exact: true }).click();
      await expect(list.getByRole('heading', { level: 2 })).toHaveText(t.waitlist.title + ' (0)');
      expect(requests).toHaveLength(1);
    });

    test('Base recovers to the disconnected summary after a single retry', async ({ page }) => {
      await installAuditSession(page, 'owner');
      const path = '**' + auditBase + '/shop/integrations/base';
      let reads = 0;
      await page.route(path, (route) =>
        ++reads === 1
          ? route.abort('internetdisconnected')
          : route.fulfill({ json: { connected: false } }),
      );
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      await page.getByRole('tab', { name: t.navigation.shopSettingsTab, exact: true }).click();
      await openImport(page, locale);
      const title = page.getByRole('heading', { name: t.shop.base.title, exact: true });
      await scaleAuditText(page, title);
      const retry = page
        .getByRole('dialog')
        .getByTestId('offline-banner')
        .getByRole('button', { name: t.offline.retry });
      await expectAuditTextFits(retry);
      await retry.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect(title).toHaveAccessibleDescription(t.shop.base.off);
      await expectAuditTextFits(page.getByText(t.shop.base.off, { exact: true }));
      expect(reads).toBe(2);
    });

    test('a pending Base sync stays busy and a double press submits once', async ({ page }) => {
      await installAuditSession(page, 'owner');
      const path = '**' + auditBase + '/shop/integrations/base';
      await page.route(path, (route) =>
        route.fulfill({
          json: {
            connected: true,
            tokenReadable: true,
            inventoryId: 'one',
            tokenHint: '1234',
            importedProducts: 5,
            syncEveryMinutes: 60,
            lastSyncAt: null,
            lastErrorCode: null,
          },
        }),
      );
      const writes: Route[] = [];
      await page.route(path + '/sync', (route) => {
        writes.push(route);
      });
      await page.goto(app.url);
      await page.getByRole('tab', { name: t.shop.open, exact: true }).click();
      await page.getByRole('tab', { name: t.navigation.shopSettingsTab, exact: true }).click();
      await openImport(page, locale);
      const card = page.getByRole('group', { name: t.shop.base.title });
      await card
        .getByRole('button', { name: t.navigation.more + ': ' + t.shop.base.title })
        .click();
      const sync = card.getByRole('button', { name: t.shop.base.syncNow, exact: true });
      await sync.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect(sync).toBeDisabled();
      await expect(sync).toHaveAttribute('aria-busy', 'true');
      await expect.poll(() => writes.length).toBe(1);
      await writes[0]!.fulfill({ json: { checked: 5, changed: 2, missing: 0, errorCode: null } });
      await expect(card.getByRole('status')).toHaveText(
        [fill(t.shop.base.checked, { n: '5' }), fill(t.shop.base.changed, { n: '2' })].join(' · '),
      );
      expect(writes).toHaveLength(1);
    });
  });
}
