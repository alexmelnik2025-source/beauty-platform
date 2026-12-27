import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { openClientTab } from './client-tabs';
import { mockClientMarket, mockEmptyBasket } from './market-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ locale: 'pl', viewport: { width: 320, height: 480 }, isMobile: true });
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) =>
    r.fulfill({ json: { items: [], total: 0, openNowCount: 0 } }),
  );
});

async function resume(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.fastForward(3600000);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

for (const tab of ['home', 'market', 'visits', 'profile'] as const) {
  test('expired session after an hour away on ' + tab, async ({ page }) => {
    await page.clock.install();
    await mockClientMarket(page, 'b13');
    await mockEmptyBasket(page);
    await page.route('**/v1/client/me/summary', (r) =>
      r.fulfill({ json: { completed: 0, salons: 0, spent: [], firstVisitAt: null } }),
    );
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'b13'));
    await page.route('**/v1/client/me', (r) =>
      r.fulfill({ json: { id: 'b13', email: 'b13@example.test', locale: 'pl' } }),
    );
    await page.goto(app.url);
    await openClientTab(page, tab);
    if (tab === 'home') {
      await page.route('**/v1/client/me', (r) => r.abort('internetdisconnected'));
      const failed = page.waitForEvent('requestfailed', (request) =>
        request.url().endsWith('/v1/client/me'),
      );
      await resume(page);
      await failed;
      expect(await page.evaluate(() => localStorage.getItem('beauty.client.session'))).toBe('b13');
    }
    await page.route('**/v1/client/me', (r) => r.fulfill({ status: 401, json: {} }));
    await resume(page);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('beauty.client.session')))
      .toBeNull();
    await openClientTab(page, 'visits');
    await expect(page.getByText(pl.discovery.emptyVisits)).toBeVisible();
    if (tab !== 'visits') return;
    const title = page.getByRole('heading', { name: pl.discovery.emptyVisits });
    await expect(title).toBeVisible();
    await title.evaluate(() => {
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules) {
          if (!(rule instanceof CSSStyleRule)) continue;
          for (const property of ['font-size', 'line-height']) {
            const size = rule.style.getPropertyValue(property);
            if (size.endsWith('px')) rule.style.setProperty(property, parseFloat(size) * 2 + 'px');
          }
        }
    });
    await expect(title).toHaveCSS('font-size', '44px');
    const catalog = page.getByRole('button', { name: pl.catalog.title, exact: true });
    await catalog.scrollIntoViewIfNeeded();
    await expect(catalog).toBeInViewport({ ratio: 0.99 });
    await catalog.click({ trial: true });
  });
}
