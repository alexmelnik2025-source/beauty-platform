import { expect, test } from '@playwright/test';
import { DICTIONARIES, LANGUAGE_NAMES, LOCALES } from '../../mobile-business/src/i18n';
import { serveApp } from './mobile-app';

for (const locale of ['tr-TR', 'sq-AL', 'de-DE']) {
  test.describe(locale, () => {
    test.use({ locale, isMobile: true, viewport: { width: 320, height: 640 } });

    test('starts in Polish and marks each language for screen readers', async ({ page }) => {
      const { server, url } = await serveApp('mobile-business');
      try {
        await page.goto(url);
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
        const { pl, uk } = DICTIONARIES;
        await expect(page.getByRole('heading', { name: pl.signIn.title })).toBeVisible();
        await page.getByRole('button', { name: `${pl.language}: Polski` }).click();
        for (const language of LOCALES) {
          const option = page.getByRole('button', { name: `· ${LANGUAGE_NAMES[language]}` });
          await expect(option).toHaveAttribute('lang', language);
          await option.scrollIntoViewIfNeeded();
          await expect(option).toBeInViewport({ ratio: 1 });
        }
        await page.getByRole('button', { name: 'UA · Українська' }).click();
        await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
        await expect(page.getByRole('heading', { name: uk.signIn.title })).toBeVisible();
        await page.reload();
        await expect(
          page.getByRole('button', { name: `${uk.language}: Українська` }),
        ).toBeVisible();
      } finally {
        server.close();
      }
    });
  });
}
