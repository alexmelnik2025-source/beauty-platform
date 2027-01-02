import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import { createSalon } from './web-salon';

test('K11: language links keep the destination before JavaScript loads', async ({
  browser,
  baseURL,
}) => {
  const page = await browser.newPage({ baseURL, javaScriptEnabled: false });
  const next = '/pl/b/studio?service=a%2Bb&staff=2#times';
  await page.goto('/pl/login?via=code&next=' + encodeURIComponent(next));
  await page.locator('.lang-menu summary').click();
  await page.locator('.lang-menu a[lang="en"]').click();
  const url = new URL(page.url());
  expect(url.pathname).toBe('/en/login');
  expect(url.searchParams.get('next')).toBe(next);
  expect(url.searchParams.get('via')).toBe('code');
  await page.close();
});

test('K11: signing in after switching language returns to the selected salon', async ({
  page,
  request,
}) => {
  const salon = await createSalon(request);
  const next = '/pl/b/' + salon.slug;
  await page.setExtraHTTPHeaders(freshAddress());
  await page.goto('/pl/login?next=' + encodeURIComponent(next));
  await page.locator('.lang-menu summary').click();
  await page.locator('.lang-menu a[lang="en"]').click();
  await page.waitForURL(/\/en\/login/);
  await page.locator('input[name=email]').fill(salon.email);
  await page.locator('input[name=password]').fill(salon.password);
  await page.locator('input[name=password]').press('Enter');
  await expect(page).toHaveURL(next);
  await expect(page.getByRole('heading', { name: salon.name })).toBeVisible();
});
