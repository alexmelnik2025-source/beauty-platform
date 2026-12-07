import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { ru } from '../../mobile-business/src/locales/ru';
import { serveApp } from './mobile-app';

test.use({ locale: 'ru-RU' });

test('starts in Polish on a Russian device and remembers a switch to Russian', async ({ page }) => {
  const app = await serveApp('mobile-business');
  try {
    await page.goto(app.url);
    const language = (name: string) => page.getByRole('button', { name, exact: true });
    await expect(page.getByText(pl.signIn.title, { exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await language(pl.language + ': Polski').click();
    await language('RU · Русский').click();
    await expect(page.getByText(ru.signIn.title, { exact: true })).toBeVisible();
    await page.reload();
    await expect(language(ru.language + ': Русский')).toBeVisible();
    await expect(page.getByText(ru.signIn.title, { exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  } finally {
    app.server.close();
  }
});
