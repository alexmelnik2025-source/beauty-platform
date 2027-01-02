import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import type { PublicSalonDirectory } from '../../mobile-client/src/api';
import { auditLocales, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const locale of auditLocales) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 740 }, isMobile: true });
    test('failed history clear stays visible and can be retried at 200% text', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const key = 'beauty.catalog.recent';
      const salon = { name: 'Studio I042', slug: 'studio-i042' };
      await page.addInitScript(
        ({ key, salon }) => {
          if (localStorage.getItem(key) !== null) return;
          localStorage.setItem(key, JSON.stringify([salon]));
          const write = Storage.prototype.setItem;
          Storage.prototype.setItem = function (name, value) {
            if (name === key) {
              Storage.prototype.setItem = write;
              throw new DOMException('Storage full', 'QuotaExceededError');
            }
            write.call(this, name, value);
          };
        },
        { key, salon },
      );
      await page.route('**/v1/public/locations?*', (route) =>
        route.fulfill({
          json: {
            items: [],
            languageCounts: {},
            specialtyCounts: {},
            openNowCount: 0,
            page: 1,
            pageSize: 20,
            total: 0,
            pageCount: 0,
            correctedQuery: null,
          } satisfies PublicSalonDirectory,
        }),
      );
      await page.goto(app.url);
      const recent = page.getByRole('group', { name: t.catalog.recent, exact: true });
      const clear = recent.getByRole('button', { name: t.catalog.clearLanguages });
      await expect(clear).toBeVisible();
      await page.evaluate(() => {
        for (const sheet of document.styleSheets) {
          for (const rule of sheet.cssRules) {
            if (!(rule instanceof CSSStyleRule)) continue;
            for (const property of ['font-size', 'line-height']) {
              const size = rule.style.getPropertyValue(property);
              if (size.endsWith('px'))
                rule.style.setProperty(property, parseFloat(size) * 2 + 'px');
            }
          }
        }
      });
      await clear.click();
      await expect(recent.getByRole('button', { name: salon.name, exact: true })).toBeVisible();
      await expectFits(recent.getByText(t.error.generic));
      await expectFits(clear);
      await clear.click();
      await expect(recent).toHaveCount(0);
      await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), key)).toBe('[]');
      await page.reload();
      await expect(page.getByText(t.discovery.recommended, { exact: true })).toBeVisible();
      await expect(recent).toHaveCount(0);
    });
  });
}
