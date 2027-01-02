import { expect, test } from '@playwright/test';

for (const locale of [
  'uk',
  'tr',
  'lt',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'lv',
  'et',
  'cs',
  'sk',
  'nl',
  'ro',
  'bg',
  'hr',
  'sl',
  'da',
  'sv',
  'fi',
  'el',
  'hu',
]) {
  test(`home fits a narrow screen with double text in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.route('**/v1/**', (route) => route.fulfill({ status: 401, json: {} }));
    await page.goto('/' + locale);
    await page.addStyleTag({ content: 'html, body { font-size: 200% !important }' });
    await expect(page.locator('main h1')).toBeVisible();
    const overflow = await page
      .locator('main h1, main button, main a, main input')
      .evaluateAll((elements) =>
        elements
          .filter((el) => {
            const rect = el.getBoundingClientRect();
            return rect.left < 0 || rect.right > innerWidth || el.scrollWidth > el.clientWidth;
          })
          .map((el) => el.textContent || el.tagName),
      );
    expect(overflow).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });
}

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  for (const locale of [
    'pl',
    'uk',
    'ru',
    'en',
    'tr',
    'sq',
    'lt',
    'de',
    'fr',
    'es',
    'it',
    'pt',
    'lv',
    'et',
    'cs',
    'sk',
    'nl',
    'ro',
    'bg',
    'hr',
    'sl',
    'da',
    'sv',
    'fi',
    'el',
    'hu',
  ]) {
    test(`home and its links keep the language in ${locale}`, async ({ page }) => {
      await page.goto('/' + locale);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.locator('main h1')).toBeVisible();
      await expect(page.getByRole('search')).toBeVisible();
      await expect(page.locator('.client-home-choice--main')).toHaveAttribute(
        'href',
        `/${locale}/salons`,
      );
      const links = await page
        .locator('a:not([lang])')
        .evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute('href')));
      for (const href of links) expect(href).toMatch(new RegExp(`^/${locale}(/|$)`));
    });
  }

  test('an unknown language still shows a readable page', async ({ page }) => {
    const response = await page.goto('/xx');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: '404' })).toBeVisible();
  });
});
