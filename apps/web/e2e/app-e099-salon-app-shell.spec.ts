import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

test.use({ viewport: { width: 320, height: 740 } });

for (const interrupted of ['auth/refresh', 'me']) {
  test(`reopens the salon list after reconnecting during ${interrupted}`, async ({
    page,
    context,
  }) => {
    await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'saved'));
    let online = false;
    const calls: string[] = [];
    await page.route('**/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname.slice(4);
      calls.push(path);
      if (!online && path === interrupted) return route.abort('connectionfailed');
      if (path === 'auth/refresh')
        return route.fulfill({ json: { accessToken: 'access', refreshToken: 'renewed' } });
      if (path === 'me') return route.fulfill({ json: { organizations: [] } });
      return route.fulfill({ status: 404 });
    });
    await page.goto(app.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    const banner = page.getByTestId('offline-banner');
    await expect(banner.getByRole('alert')).toHaveText(pl.offline.title);
    await expect(banner.getByRole('button')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await context.setOffline(true);
    online = true;
    await context.setOffline(false);
    await expect(banner).toHaveCount(0);
    await expect(page.getByRole('button', { name: pl.salons.create })).toBeVisible();
    expect(calls).toEqual(['auth/refresh', interrupted, 'me']);
  });
}

test('reconnecting after a failed code request keeps the contact without sending again', async ({
  page,
  context,
}) => {
  let sends = 0;
  await page.route('**/v1/auth/code', (route) => {
    sends++;
    return route.abort('connectionfailed');
  });
  await page.goto(app.url);
  const contact = page.getByLabel(pl.signIn.contact);
  await contact.fill('employee@example.com');
  await page.getByRole('button', { name: pl.signIn.sendCode }).click();
  const banner = page.getByTestId('offline-banner');
  await expect(banner).toBeVisible();
  await context.setOffline(true);
  await context.setOffline(false);
  await expect(banner).toHaveCount(0);
  await expect(contact).toHaveValue('employee@example.com');
  expect(sends).toBe(1);
});
