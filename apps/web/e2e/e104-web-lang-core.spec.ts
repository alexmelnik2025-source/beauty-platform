import { expect, test } from '@playwright/test';

test('short links use whole language subtags and preserve booking parameters', async ({
  request,
}) => {
  for (const [header, expected] of [
    ['rup', 'pl'],
    ['rup, uk-UA;q=0.8', 'uk'],
    ['de-DE', 'pl'],
    ['sq-AL;q=0.3, tr-TR;q=0.9', 'tr'],
  ] as const) {
    const response = await request.get('/s/Salon?embed=1', {
      headers: { 'Accept-Language': header },
      maxRedirects: 0,
    });
    expect(response.status()).toBe(307);
    expect(response.headers().location).toMatch(new RegExp('/' + expected + '/b/salon\\?embed=1$'));
  }
});

for (const locale of ['tr', 'sq']) {
  test(`/${locale}/app uses English from network failure through sign-in`, async ({ page }) => {
    let offline = true;
    await page.route('**/v1/auth/refresh', (route) =>
      offline ? route.abort() : route.fulfill({ status: 401 }),
    );
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/' + locale + '/app');
    await expect(page.locator('main button')).toBeVisible();
    await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
    const retry = page.locator('main button');
    await expect(retry).toHaveText('Try again');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    offline = false;
    await retry.click();
    await expect(page.locator('.lang-menu summary')).toHaveAttribute('aria-label', 'Language: EN');
    await page.locator('.lang-menu summary').click();
    await expect(page.locator('.lang-menu a')).toHaveText(['PL', 'UA', 'RU', 'EN']);
    await expect(page).toHaveURL(/\/en\/login$/);
  });
}
