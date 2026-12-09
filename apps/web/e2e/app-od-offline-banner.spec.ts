import { expect, test } from '@playwright/test';
import { serveApp } from './mobile-app';
import { pl } from '../../mobile-business/src/locales/pl';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test(`one banner retries the interrupted salon list at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'saved'));
    await page.route('**/v1/auth/refresh', (route) =>
      route.fulfill({ json: { accessToken: 'access', refreshToken: 'renewed' } }),
    );
    let online = false;
    let reads = 0;
    await page.route('**/v1/me', (route) => {
      reads++;
      return online
        ? route.fulfill({ json: { organizations: [] } })
        : route.abort('connectionfailed');
    });
    await page.goto(app.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important; }' });
    const banner = page.getByTestId('offline-banner');
    await expect(page.getByRole('alert')).toHaveCount(1);
    await expect(banner.getByRole('alert')).toHaveText(pl.offline.title);
    await expect(banner).toBeInViewport();
    await expect(banner.getByText(pl.offline.hint)).toHaveCount(0);
    const retry = page.getByRole('button', { name: pl.offline.retry, exact: true });
    await expect(retry).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await retry.click();
    await expect(retry).toBeEnabled();
    online = true;
    await retry.click();
    await expect(banner).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Załóż salon' })).toBeVisible();
    expect(reads).toBe(3);
  });
}
