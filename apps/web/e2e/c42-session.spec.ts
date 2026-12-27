import { expect, test, type Page } from '@playwright/test';

const calendar = '/pl/app/calendar';
const refresh = '**/v1/auth/refresh';
const me = {
  user: { id: 'u', name: 'Anna', email: 'anna@example.org' },
  organizations: [{ id: 'org', name: 'Salon', role: 'owner' }],
};

async function cabinet(page: Page) {
  await page.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/v1/me') return route.fulfill({ json: me });
    if (path.endsWith('/permissions'))
      return route.fulfill({ json: { me: { role: 'owner', access: 'owner', permissions: {} } } });
    if (path.endsWith('/locations'))
      return route.fulfill({
        json: [{ id: 'loc', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' }],
      });
    if (path.endsWith('/refresh')) return route.fulfill({ json: { accessToken: 'test' } });
    if (path.endsWith('/logout')) return route.fulfill({ status: 204 });
    return route.fulfill({ status: 503, json: {} });
  });
}

test('two tabs rotate the shared cookie one at a time', async ({ context, page }) => {
  const other = await context.newPage();
  const tabs = [page, other];
  const cookies: (string | null)[] = [];
  for (const tab of tabs) {
    await cabinet(tab);
    await tab.route(refresh, async (route) => {
      cookies.push(await route.request().headerValue('cookie'));
      // Keep the first response in flight while the second tab starts.
      if (cookies.length === 1) await new Promise((resolve) => setTimeout(resolve, 700));
      await route.fulfill({
        headers: { 'Set-Cookie': 'rotation=next; HttpOnly; Path=/v1/auth' },
        json: { accessToken: 'test' },
      });
    });
  }
  await Promise.all(tabs.map((tab) => tab.goto(calendar)));
  await Promise.all(
    tabs.map((tab) =>
      expect(tab.getByRole('button', { name: 'Wyloguj', exact: true })).toBeVisible({
        timeout: 15000,
      }),
    ),
  );
  expect(cookies).toHaveLength(2);
  expect(cookies[1]).toContain('rotation=next');
});

test('expired session returns to login', async ({ page }) => {
  await page.route(refresh, (route) => route.fulfill({ status: 401, json: {} }));
  await page.goto(calendar);
  await expect(page).toHaveURL(/\/pl\/login$/);
});

async function largeText(page: Page) {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
}

for (const endpoint of ['auth/refresh', 'me']) {
  test('retry after losing connection to ' + endpoint, async ({ page }) => {
    await cabinet(page);
    let offline = true;
    await page.route('**/v1/' + endpoint, (route) => (offline ? route.abort() : route.fallback()));
    await page.goto(calendar);
    await expect(page.getByText(/Brak połączenia z serwerem/)).toBeVisible();
    await largeText(page);
    offline = false;
    await page.getByRole('button', { name: 'Spróbuj ponownie' }).click();
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(page.getByRole('button', { name: 'Wyloguj', exact: true })).toBeVisible();
  });
}

for (const fail of [true, false]) {
  test('clear salon on logout, network failure = ' + fail, async ({ page }) => {
    await cabinet(page);
    await page.goto(calendar);
    const logout = page.getByRole('button', { name: 'Wyloguj', exact: true });
    await expect(logout).toBeVisible();
    await page.evaluate(() => localStorage.setItem('bp.loc', 'loc'));
    if (fail) await page.route('**/v1/auth/logout', (route) => route.abort(), { times: 1 });
    await logout.click();
    if (fail) {
      await expect(page.getByText(/Brak połączenia z serwerem/)).toBeVisible();
      await largeText(page);
      await page.getByRole('button', { name: 'Wyloguj', exact: true }).click();
    }
    await expect(page).toHaveURL(/\/pl\/login$/);
    expect(
      await page.evaluate(() => [localStorage.getItem('bp.org'), localStorage.getItem('bp.loc')]),
    ).toEqual([null, null]);
  });
}

for (const status of ['pending', 'accepted', 'offline']) {
  test('invite: ' + status, async ({ page }) => {
    await cabinet(page);
    let offline = status === 'offline';
    await page.route('**/v1/invitations/sample', (route) =>
      offline
        ? route.abort()
        : route.fulfill({
            json: {
              status: status === 'accepted' ? status : 'pending',
              email: 'other@example.org',
              role: 'owner',
              organizationName: 'Salon',
            },
          }),
    );
    await page.goto('/pl/invite/sample');
    if (offline) {
      await expect(page.getByText(/Brak połączenia z serwerem/)).toBeVisible();
      await largeText(page);
      offline = false;
      await page.getByRole('button', { name: 'Spróbuj ponownie' }).click();
    }
    await expect(
      page.getByText(status === 'accepted' ? /To zaproszenie jest nieaktualne/ : /na inny adres/),
    ).toBeVisible();
    await expect(page.locator('main button')).toHaveCount(0);
  });
}

test('registration double click sends once and displays the recipient', async ({ page }) => {
  let requests = 0;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/auth/register', async (route) => {
    requests++;
    await pending;
    await route.fulfill({ status: 204 });
  });
  await page.goto('/pl/register');
  await page.locator('[name=name]').fill('Anna');
  const email = page.locator('input[name=email]');
  await email.fill(me.user.email);
  await page.locator('input[name=password]').fill('sample-registration');
  await page.locator('form button').dblclick();
  await expect.poll(() => requests).toBe(1);
  if (await email.isEditable()) await email.fill('edited@example.org');
  release();
  await expect(page.getByText('Sprawdź skrzynkę')).toBeVisible();
  await expect(page.locator('main')).toContainText(me.user.email);
  expect(requests).toBe(1);
  await largeText(page);
});

test('external next falls back to the local calendar', async ({ page }) => {
  await cabinet(page);
  await page.route('**/v1/auth/login', (route) => route.fulfill({ json: { accessToken: 'test' } }));
  await page.goto('/pl/login?next=%2F%2Fexample.org');
  await page.locator('input[name=email]').fill(me.user.email);
  await page.locator('input[name=password]').fill('sample-login');
  await page.getByRole('button', { name: 'Zaloguj się', exact: true }).click();
  await expect(page).toHaveURL(calendar);
});
