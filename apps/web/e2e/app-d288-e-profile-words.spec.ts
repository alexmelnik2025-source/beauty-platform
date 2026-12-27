import { expect, test } from '@playwright/test';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'en-US' });

test('the visible consent label identifies the button for voice control', async ({ page }) => {
  const app = await serveApp('mobile-client');
  try {
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'd288e'));
    await page.route('**/v1/**', (route) =>
      route.fulfill({
        json:
          new URL(route.request().url()).pathname === '/v1/client/me'
            ? { id: 'd288e', email: 'client@example.test', locale: 'en', receiveVisitSummary: true }
            : { items: [], total: 0 },
      }),
    );
    await page.goto(app.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await openClientTab(page, 'profile');
    const button = page.getByRole('button').filter({ has: page.getByText(/^Consents?$/) });
    const label = await button.getByText(/^Consents?$/).innerText();
    await expect(button).toHaveAccessibleName(new RegExp(label, 'i'));
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
  } finally {
    app.server.close();
  }
});
