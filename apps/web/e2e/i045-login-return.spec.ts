import { expect, test, type Page } from '@playwright/test';

const next = '/pl/invite/i045?source=a%2Bb&step=2#join';
const login = '/pl/login?next=' + encodeURIComponent(next);

test.use({ viewport: { width: 320, height: 800 } });

async function changeLanguage(page: Page) {
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  await page.locator('.lang-menu summary').click();
  await page.locator('.lang-menu a[lang="en"]').click();
  await page.waitForURL(/\/en\//);
}

for (const mode of ['password', 'code']) {
  test(`language keeps the return address for ${mode} sign-in`, async ({ page }) => {
    await page.goto(login + (mode === 'code' ? '&via=code' : ''));
    await expect(page.locator('main a.btn--quiet')).toHaveAttribute('href', /next=/);
    await changeLanguage(page);
    const url = new URL(page.url());
    expect(url.pathname).toBe('/en/login');
    expect(url.searchParams.get('via')).toBe(mode === 'code' ? 'code' : null);
    expect(url.searchParams.get('next')).toBe(next);
  });
}

for (const path of ['forgot-password', 'register']) {
  test(`return to login after changing language on ${path}`, async ({ page }) => {
    await page.goto(login);
    await expect(page.locator('main a.btn--quiet')).toHaveAttribute('href', /next=/);
    await page.locator(`main a[href^="/pl/${path}"]`).click();
    await page.waitForURL(new RegExp('/pl/' + path));
    await changeLanguage(page);
    await page.locator('main a[href^="/en/login"]').click();
    await page.waitForURL(/\/en\/login/);
    expect(new URL(page.url()).searchParams.get('next')).toBe(next);
  });
}
