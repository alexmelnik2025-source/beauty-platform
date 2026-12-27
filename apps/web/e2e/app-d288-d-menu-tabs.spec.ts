import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 800 }, isMobile: true });

test('a denied website code copy identifies the code action and allows retry', async ({ page }) => {
  const app = await serveApp('mobile-business');
  try {
    await installAuditSession(page, 'owner');
    await page.addInitScript(() => {
      let denied = true;
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (code: string) => {
            if (denied) {
              denied = false;
              throw new Error('Permission denied');
            }
            sessionStorage.setItem('copied', code);
          },
        },
      });
    });
    await page.goto(app.url);
    const b = pl.bookingLink;
    await openBusinessMenu(page, b.title);
    await page.getByRole('button', { name: pl.navigation.more, exact: true }).click();
    const copy = page.getByRole('button', { name: b.embedCopy + ': ' + b.embedTitle });
    await copy.click();
    const status = page.getByRole('status');
    await expect(status).toContainText(b.embedCopy);
    await expect(status).toContainText(pl.error.generic);
    await copy.click();
    await expect(status).toHaveText(b.codeCopied);
    expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toContain('<script');
  } finally {
    app.server.close();
  }
});
