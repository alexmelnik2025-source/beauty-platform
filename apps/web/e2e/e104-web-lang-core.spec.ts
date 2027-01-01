import { expect, test, type Page } from '@playwright/test';
import { auditBase, installAuditSession } from './audit-business';

test('short links use whole language subtags and preserve booking parameters', async ({
  request,
}) => {
  for (const [header, expected] of [
    ['rup', 'pl'],
    ['rup, uk-UA;q=0.8', 'uk'],
    ['ga-IE', 'pl'],
    ['nl-NL', 'nl'],
    ['de-DE', 'de'],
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

for (const locale of [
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

const toLanguage = async (page: Page, name: string) => {
  await page.locator('.lang-menu summary').click();
  await page.locator('.lang-menu').getByRole('link', { name, exact: true }).click();
};

test('changing the language of the sign-in page keeps what was typed', async ({ page }) => {
  await page.route('**/v1/auth/code', (route) => route.fulfill({ status: 204 }));
  await page.goto('/pl/login');
  const email = page.locator('input[name="email"]');
  const password = page.locator('input[name="password"]');
  await email.fill('anna@example.com');
  await password.fill('typed-password-1');

  await toLanguage(page, 'EN');
  await page.waitForURL(/\/en\/login$/);
  await expect(page.getByRole('heading', { name: 'Salon dashboard' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(email).toHaveValue('anna@example.com');
  await expect(password).toHaveValue('typed-password-1');
  // The password is handed over in memory only.
  expect(
    await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])),
  ).not.toContain('typed-password-1');

  // The current language goes nowhere, and a page opened later starts empty.
  await toLanguage(page, 'EN');
  await page.locator('.auth-card a[href="/en/register"]').click();
  await page.waitForURL(/\/en\/register$/);
  await page.locator('a[href="/en/login"]').first().click();
  await page.waitForURL(/\/en\/login$/);
  await expect(password).toHaveValue('');

  // Signing in with a code: the address, the sent code's field and what is in it.
  await page.locator('.auth-card a[href="/en/login?via=code"]').click();
  await email.fill('anna@example.com');
  await page.locator('.auth-card button').click();
  const code = page.locator('input[name="code"]');
  await code.fill('123');
  await toLanguage(page, 'UA');
  await page.waitForURL(/\/uk\/login\?via=code$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  await expect(email).toHaveValue('anna@example.com');
  await expect(code).toHaveValue('123');
});

for (const [locale, two, five] of [
  ['pl', '2 nieudane próby z rzędu · błąd', '5 nieudanych prób z rzędu · błąd'],
  ['uk', '2 невдалі спроби поспіль · помилка', '5 невдалих спроб поспіль · помилка'],
  ['ru', '2 неудачные попытки подряд · ошибка', '5 неудачных попыток подряд · ошибка'],
  ['en', '2 failed attempts in a row · error', '5 failed attempts in a row · error'],
] as const) {
  test(`${locale}: failed Base renewals are counted in the right form`, async ({ page }) => {
    await installAuditSession(page, 'owner');
    await page.route('**' + auditBase + '/staff-alerts', (route) => route.fulfill({ status: 404 }));
    await page.route('**/v1/me/notifications?*', (route) =>
      route.fulfill({
        json: [2, 5].map((failures) => ({
          id: `sync-${failures}`,
          organizationId: 'org',
          type: 'shop.sync_failed',
          appointmentId: null,
          read: true,
          createdAt: '2026-12-10T08:00:00Z',
          data: {
            locationId: 'loc',
            date: '2026-12-10',
            time: '09:00',
            errorCode: 'BASE_ERROR',
            failures,
          },
        })),
      }),
    );
    await page.goto(`/${locale}/app/notifications`);
    const list = page.locator('ul.list');
    await expect(list.getByText(`${two} BASE_ERROR`)).toBeVisible();
    await expect(list.getByText(`${five} BASE_ERROR`)).toBeVisible();
  });
}
