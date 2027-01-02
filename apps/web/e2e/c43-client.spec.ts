import { test, expect, type Page } from '@playwright/test';

test.use({ viewport: { width: 320, height: 800 } });
const person = { email: 'first@example.com', receiveVisitSummary: true };
const visit = {
  id: 'a',
  time: '10:15',
  date: '2026-12-25',
  currency: 'PLN',
  service: { name: 'Haircut', priceGrosze: 5000 },
  discountGrosze: 0,
  staff: { displayName: 'Eva' },
  salon: { name: 'Studio', slug: 'studio' },
  status: 'confirmed',
  bookAgain: null,
};
const expired = { status: 401, json: { error: { code: 'UNAUTHORIZED' } } };
async function setup(page: Page) {
  let active: typeof person | null = person;
  await page.context().route('**/v1/client/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/products'))
      return route.fulfill({ json: { reservations: [], available: [] } });
    if (path.endsWith('/appointments') && route.request().url().endsWith('scope=upcoming')) {
      return route.fulfill({ json: { items: active === person ? [visit] : [] } });
    }
    if (path.endsWith('/logout')) active = null;
    if (path.endsWith('/verify')) active = { ...person, email: 'second@example.com' };
    if (path.endsWith('/me')) return route.fulfill(active ? { json: active } : expired);
    return route.fulfill({
      json: path.endsWith('/verify') ? { person: active } : { items: [], completed: 0 },
    });
  });
}
const tabs = (page: Page) => page.locator('.tabs--four button');
async function login(page: Page) {
  await page.locator('input[type=email]').fill('second@example.com');
  await page.locator('form button').first().click();
  await page.locator('#visits-code').fill('123456');
  await page.locator('form button').first().click();
  await expect(page.getByText(/second@example.com/)).toBeVisible();
}

test('logout clears the saved booking and signs out other open visits tabs', async ({
  page,
  context,
}) => {
  await setup(page);
  // The booking was left in this very tab: both stores hold the same mark.
  await page.addInitScript(() => {
    const resumeId = 'c43';
    sessionStorage.setItem('bp_resume_booking', resumeId);
    localStorage.setItem(
      'bp_resume_booking',
      JSON.stringify({ slug: 'old', salonName: 'Old Salon', savedAt: Date.now(), resumeId }),
    );
  });
  await page.goto('/en/c');
  await expect(page.getByTestId('resume-booking')).toBeVisible();
  const other = await context.newPage();
  await other.goto('/en/c');
  await expect(other.getByText(/first@example.com/)).toBeVisible();
  await expect(other.locator('a[href="/en/c/a"]')).toBeVisible();
  await page.bringToFront();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('input[type=email]')).toBeVisible();
  await expect.soft(page.getByTestId('resume-booking')).toHaveCount(0);
  await expect.soft(other.locator('input[type=email]')).toBeVisible();
  await login(page);
  await expect(other.getByText(/second@example.com/)).toBeVisible();
  for (const tab of [page, other]) {
    await expect(tab.locator('a[href="/en/c/a"]')).toHaveCount(0);
    await expect(tab.getByText(/first@example.com/)).toHaveCount(0);
  }
  await expect(page.getByTestId('resume-booking')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('bp_resume_booking'))).toBeNull();
});

for (const [index, path] of ['waitlist', 'me/summary', 'loyalty', 'favorites'].entries()) {
  test('resume the selected tab after a 401 from ' + path, async ({ page }) => {
    await setup(page);
    await page.route('**/v1/client/' + path, (r) => r.fulfill(expired));
    await page.goto('/en/c');
    if (index) await tabs(page).nth(index).click();
    await expect(page.locator('input[type=email]')).toBeVisible();
    await page.unroute('**/v1/client/' + path);
    await login(page);
    await expect(tabs(page).nth(index)).toHaveAttribute('aria-pressed', 'true');
  });
}

test('a late upcoming response cannot overwrite history', async ({ page }) => {
  await setup(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/appointments?scope=upcoming', async (r) => {
    await gate;
    await r.fulfill({ json: { items: [visit] } });
  });
  await page.route('**/appointments?scope=past', (r) =>
    r.fulfill({ json: { items: [{ ...visit, id: 'old', time: '14:30', status: 'completed' }] } }),
  );
  const requested = page.waitForRequest('**/appointments?scope=upcoming');
  await page.goto('/en/c');
  await requested;
  await tabs(page).nth(1).click();
  const row = page.locator('a[href="/en/c/old"]');
  await expect(row).toBeVisible();
  const done = page.waitForResponse('**/appointments?scope=upcoming');
  release();
  await (await done).finished();
  await tabs(page).nth(1).click();
  await expect(row).toBeVisible();
  await expect(page.locator('a[href*="/b/"]')).toHaveCount(0);
});

test('the offer disappears at its deadline', async ({ page }) => {
  await setup(page);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60000));
  const start = await page.evaluate(() => Date.now());
  await page.route('**/v1/client/waitlist', (r) =>
    r.fulfill({
      json: {
        items: [
          {
            id: 'one',
            serviceName: 'Cut',
            date: visit.date,
            salon: { name: 'Studio', timezone: 'Europe/Warsaw' },
            status: 'offered',
            offer: {
              time: '13:30',
              date: visit.date,
              expiresAt: new Date(start + 5000).toISOString(),
            },
          },
        ],
      },
    }),
  );
  await page.goto('/en/c');
  await page.addStyleTag({ content: 'html,body {font-size:32px !important}' });
  const actions = page.getByTestId('client-waitlist').getByRole('group');
  await expect(actions).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.clock.fastForward(5100);
  await expect(actions).toHaveCount(0);
});

for (const lang of [
  'en',
  'pl',
  'ru',
  'uk',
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
  test(lang + ' visits fit at 320px with double text', async ({ page }) => {
    await setup(page);
    await page.goto('/' + lang + '/c');
    await page.addStyleTag({ content: 'html,body {font-size:32px !important}' });
    await expect(tabs(page)).toHaveCount(4);
    expect(
      await tabs(page).evaluateAll((buttons) =>
        buttons.filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent),
      ),
    ).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
  });
}

test('returning to a visit shows a salon cancellation', async ({ page }) => {
  await setup(page);
  let cancelled = false;
  await page.route('**/v1/client/appointments/a', (r) =>
    r.fulfill({
      json: {
        ...visit,
        timezone: 'Europe/Warsaw',
        changeableUntil: '2026-12-24T11:00:00Z',
        coupons: [],
        status: cancelled ? 'cancelled' : 'confirmed',
        canChange: !cancelled,
      },
    }),
  );
  await page.goto('/en/c/a');
  await page.addStyleTag({ content: 'html,body {font-size:32px !important}' });
  await expect(page.getByText('Confirmed', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  cancelled = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
});

test('double clicking remove sends one deletion', async ({ page }) => {
  await setup(page);
  await page.route('**/client/favorites', (r) => r.fulfill({ json: { items: [visit.salon] } }));
  let calls = 0;
  await page.route('**/favorites/studio', (r) => {
    calls++;
    return r.fulfill({ json: {} });
  });
  await page.goto('/en/c?tab=favorites');
  await page.locator('article button').dblclick();
  await expect(page.locator('article')).toHaveCount(0);
  expect(calls).toBe(1);
});

test('the history keeps the times and currencies of all three salons', async ({ page }) => {
  await setup(page);
  const items = ['PLN', 'EUR', 'USD'].map((currency, i) => ({
    ...visit,
    id: String(i),
    currency,
    timezone: ['Europe/Warsaw', 'Europe/Lisbon', 'America/New_York'][i],
    salon: { name: 'Salon ' + i, slug: 'salon-' + i },
    time: '1' + i + ':15',
    status: 'completed',
  }));
  await page.route('**/appointments?scope=past', (r) => r.fulfill({ json: { items } }));
  await page.goto('/en/c');
  await tabs(page).nth(1).click();
  for (const item of items) {
    const row = page.locator('a[href="/en/c/' + item.id + '"]');
    await expect(row).toContainText(item.currency === 'USD' ? '12:15 PM' : item.time);
    // Zloty reads "50,00 zł" in every language and a salon in the USA "$50.00"; other
    // currencies keep the reader's format.
    await expect(row).toContainText(
      new Intl.NumberFormat({ PLN: 'pl-PL', USD: 'en-US' }[item.currency] ?? 'en-GB', {
        style: 'currency',
        currency: item.currency,
      }).format(50),
    );
  }
  await expect(page.locator('a[href*="/b/"]')).toHaveCount(0);
});
